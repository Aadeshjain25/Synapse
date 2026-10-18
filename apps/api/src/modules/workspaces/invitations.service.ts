import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Membership, WorkspaceInvitation, WorkspaceRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';

import { sha256Hex } from '../../common/hash';
import type { AppConfig } from '../../config/app.config';
import { PrismaService } from '../../core/database/prisma.service';
import type {
  CreatedInvitationDto,
  CreateInvitationDto,
  InvitationDto,
} from './dto/workspace.dto';
import { PlansService } from '../plans/plans.service';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InvitationsService {
  private readonly webUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
    private readonly plans: PlansService,
  ) {
    this.webUrl = configService.getOrThrow<AppConfig>('app').webUrl;
  }

  /**
   * Creates a single-use, 7-day invitation. Any earlier pending invitation for
   * the same email in this workspace is revoked, so only the newest link works.
   */
  async create(
    actor: Membership,
    dto: CreateInvitationDto,
  ): Promise<CreatedInvitationDto> {
    const alreadyMember = await this.prisma.membership.findFirst({
      where: { workspaceId: actor.workspaceId, user: { email: dto.email } },
    });
    if (alreadyMember) {
      throw new ConflictException(
        'This person is already a member of the workspace.',
      );
    }
    await this.plans.assertSeat(actor.workspaceId);

    const token = randomBytes(32).toString('base64url');
    const now = new Date();

    const invitation = await this.prisma.$transaction(async (tx) => {
      await tx.workspaceInvitation.updateMany({
        where: {
          workspaceId: actor.workspaceId,
          email: dto.email,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      return tx.workspaceInvitation.create({
        data: {
          workspaceId: actor.workspaceId,
          email: dto.email,
          role: dto.role ?? WorkspaceRole.MEMBER,
          tokenHash: hashToken(token),
          invitedById: actor.userId,
          expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
        },
      });
    });

    return {
      ...toDto(invitation),
      acceptUrl: `${this.webUrl}/invite?token=${token}`,
    };
  }

  /** Pending (not accepted, not revoked, not expired) invitations. */
  async listPending(workspaceId: string): Promise<InvitationDto[]> {
    const invitations = await this.prisma.workspaceInvitation.findMany({
      where: {
        workspaceId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    return invitations.map(toDto);
  }

  async revoke(workspaceId: string, invitationId: string): Promise<void> {
    const { count } = await this.prisma.workspaceInvitation.updateMany({
      where: {
        id: invitationId,
        workspaceId,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (count === 0)
      throw new NotFoundException('Pending invitation not found.');
  }

  /**
   * The logged-in user accepts an invitation. The invitation's email must match
   * the user's email, so a forwarded or leaked link is useless to anyone else.
   */
  async accept(
    userId: string,
    token: string,
  ): Promise<{ workspaceId: string; role: WorkspaceRole }> {
    const invitation = await this.prisma.workspaceInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!invitation) throw new NotFoundException('Invitation not found.');

    if (invitation.acceptedAt || invitation.revokedAt) {
      throw new GoneException('This invitation is no longer valid.');
    }
    if (invitation.expiresAt <= new Date()) {
      throw new GoneException('This invitation has expired.');
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    if (user.email !== invitation.email) {
      throw new ForbiddenException(
        'This invitation was sent to a different email address.',
      );
    }

    // The invitation already holds a seat; only check members already in.
    await this.plans.assertSeat(invitation.workspaceId, false);

    return this.prisma.$transaction(async (tx) => {
      // Conditional update: a double-click or replay can only accept once.
      const { count } = await tx.workspaceInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date(), acceptedById: userId },
      });
      if (count === 0)
        throw new GoneException('This invitation is no longer valid.');

      const existing = await tx.membership.findUnique({
        where: {
          userId_workspaceId: { userId, workspaceId: invitation.workspaceId },
        },
      });
      if (existing) {
        throw new ConflictException(
          'You are already a member of this workspace.',
        );
      }

      const membership = await tx.membership.create({
        data: {
          userId,
          workspaceId: invitation.workspaceId,
          role: invitation.role,
        },
      });
      return { workspaceId: membership.workspaceId, role: membership.role };
    });
  }
}

const hashToken = sha256Hex;

const toDto = (i: WorkspaceInvitation): InvitationDto => ({
  id: i.id,
  email: i.email,
  role: i.role,
  expiresAt: i.expiresAt,
  createdAt: i.createdAt,
});
