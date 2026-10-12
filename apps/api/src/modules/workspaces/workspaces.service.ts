import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Membership, Prisma, WorkspaceRole } from '@prisma/client';

import { uniqueSlug } from '../../common/slug';
import { PrismaService } from '../../core/database/prisma.service';
import type {
  CreateWorkspaceDto,
  MemberDto,
  UpdateWorkspaceDto,
  WorkspaceDto,
} from './dto/workspace.dto';
import { hasAtLeast } from './workspace-roles';

const LAST_OWNER =
  'A workspace must keep at least one owner. Promote someone else to OWNER first.';

@Injectable()
export class WorkspacesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Workspaces the user belongs to, with their role in each. */
  async listForUser(userId: string): Promise<WorkspaceDto[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId },
      include: {
        workspace: { include: { _count: { select: { memberships: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      role: m.role,
      memberCount: m.workspace._count.memberships,
      createdAt: m.workspace.createdAt,
    }));
  }

  async create(userId: string, dto: CreateWorkspaceDto): Promise<WorkspaceDto> {
    try {
      const workspace = await this.prisma.workspace.create({
        data: {
          name: dto.name,
          slug: dto.slug ?? uniqueSlug(dto.name),
          memberships: { create: { userId, role: WorkspaceRole.OWNER } },
        },
      });
      return {
        ...this.pick(workspace),
        role: WorkspaceRole.OWNER,
        memberCount: 1,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('This slug is already taken.');
      }
      throw error;
    }
  }

  async get(membership: Membership): Promise<WorkspaceDto> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: membership.workspaceId },
      include: { _count: { select: { memberships: true } } },
    });
    return {
      ...this.pick(workspace),
      role: membership.role,
      memberCount: workspace._count.memberships,
    };
  }

  async rename(
    membership: Membership,
    dto: UpdateWorkspaceDto,
  ): Promise<WorkspaceDto> {
    await this.prisma.workspace.update({
      where: { id: membership.workspaceId },
      data: { name: dto.name },
    });
    return this.get(membership);
  }

  /** Deletes the workspace and everything in it (memberships, invitations, repositories, scans). */
  async delete(membership: Membership): Promise<void> {
    await this.prisma.workspace.delete({
      where: { id: membership.workspaceId },
    });
  }

  // ─── Members ────────────────────────────────────────────────────────────

  async listMembers(workspaceId: string): Promise<MemberDto[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { workspaceId },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => ({
      userId: m.userId,
      email: m.user.email,
      name: m.user.name,
      avatarUrl: m.user.avatarUrl,
      role: m.role,
      joinedAt: m.createdAt,
    }));
  }

  /**
   * Rules: ADMIN+ may change roles (route guard). Only an OWNER may grant OWNER
   * or change an existing OWNER. The last OWNER can't be demoted.
   */
  async changeRole(
    actor: Membership,
    targetUserId: string,
    role: WorkspaceRole,
  ): Promise<MemberDto> {
    const target = await this.findMember(actor.workspaceId, targetUserId);

    const touchesOwnership =
      role === WorkspaceRole.OWNER || target.role === WorkspaceRole.OWNER;
    if (touchesOwnership && actor.role !== WorkspaceRole.OWNER) {
      throw new ForbiddenException(
        'Only an owner can grant or change the OWNER role.',
      );
    }

    if (target.role === WorkspaceRole.OWNER && role !== WorkspaceRole.OWNER) {
      await this.assertNotLastOwner(actor.workspaceId);
    }

    await this.prisma.membership.update({
      where: { id: target.id },
      data: { role },
    });

    const [member] = (await this.listMembers(actor.workspaceId)).filter(
      (m) => m.userId === targetUserId,
    );
    return member;
  }

  /**
   * Anyone may remove themselves (leave). Removing someone else needs ADMIN+,
   * and removing an OWNER needs OWNER. The last OWNER can never be removed.
   */
  async removeMember(actor: Membership, targetUserId: string): Promise<void> {
    const target = await this.findMember(actor.workspaceId, targetUserId);
    const isSelf = target.userId === actor.userId;

    if (!isSelf && !hasAtLeast(actor.role, WorkspaceRole.ADMIN)) {
      throw new ForbiddenException(
        'Only admins and owners can remove members.',
      );
    }
    if (target.role === WorkspaceRole.OWNER) {
      if (!isSelf && actor.role !== WorkspaceRole.OWNER) {
        throw new ForbiddenException('Only an owner can remove another owner.');
      }
      await this.assertNotLastOwner(actor.workspaceId);
    }

    await this.prisma.membership.delete({ where: { id: target.id } });
  }

  // ─── internals ──────────────────────────────────────────────────────────

  private async findMember(
    workspaceId: string,
    userId: string,
  ): Promise<Membership> {
    const member = await this.prisma.membership.findUnique({
      where: { userId_workspaceId: { userId, workspaceId } },
    });
    if (!member)
      throw new NotFoundException('Member not found in this workspace.');
    return member;
  }

  private async assertNotLastOwner(workspaceId: string): Promise<void> {
    const owners = await this.prisma.membership.count({
      where: { workspaceId, role: WorkspaceRole.OWNER },
    });
    if (owners <= 1) throw new ConflictException(LAST_OWNER);
  }

  private pick(w: { id: string; name: string; slug: string; createdAt: Date }) {
    return { id: w.id, name: w.name, slug: w.slug, createdAt: w.createdAt };
  }
}
