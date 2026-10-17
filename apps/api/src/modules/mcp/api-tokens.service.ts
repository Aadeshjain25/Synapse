import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ApiToken } from '@prisma/client';
import { randomBytes } from 'node:crypto';

import { sha256Hex } from '../../common/hash';

import { PrismaService } from '../../core/database/prisma.service';
import type { ApiTokenDto, CreatedApiTokenDto } from './api-tokens.dto';

export const TOKEN_PREFIX = 'syn_';
const MAX_TOKENS_PER_USER = 20;
/** Don't write lastUsedAt on every call. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export const hashToken = sha256Hex;

export interface TokenOwner {
  tokenId: string;
  userId: string;
  workspaceId: string;
}

/**
 * Personal tokens for AI agents (Claude Code, Cursor…). One token = one user
 * in one workspace. The plain token is returned once at creation; only its
 * SHA-256 hash is stored, so a database leak can't be replayed.
 */
@Injectable()
export class ApiTokensService {
  constructor(private readonly prisma: PrismaService) {}

  async list(workspaceId: string, userId: string): Promise<ApiTokenDto[]> {
    const tokens = await this.prisma.apiToken.findMany({
      where: { workspaceId, userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return tokens.map(toDto);
  }

  async create(
    workspaceId: string,
    userId: string,
    name: string,
  ): Promise<CreatedApiTokenDto> {
    const active = await this.prisma.apiToken.count({
      where: { workspaceId, userId, revokedAt: null },
    });
    if (active >= MAX_TOKENS_PER_USER) {
      throw new BadRequestException(
        `You already have ${MAX_TOKENS_PER_USER} tokens here. Revoke one first.`,
      );
    }
    const token = `${TOKEN_PREFIX}${randomBytes(30).toString('base64url')}`;
    const row = await this.prisma.apiToken.create({
      data: {
        workspaceId,
        userId,
        name: name.trim(),
        prefix: token.slice(0, 8),
        tokenHash: hashToken(token),
      },
    });
    return { ...toDto(row), token };
  }

  async revoke(workspaceId: string, userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.apiToken.updateMany({
      where: { id, workspaceId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!count) throw new NotFoundException('Token not found.');
  }

  /** The token's owner, if the token is valid and its user is still a member. */
  async resolve(token: string | undefined): Promise<TokenOwner | null> {
    if (!token?.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
    const row = await this.prisma.apiToken.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!row || row.revokedAt) return null;
    const member = await this.prisma.membership.findUnique({
      where: {
        userId_workspaceId: {
          userId: row.userId,
          workspaceId: row.workspaceId,
        },
      },
      select: { id: true },
    });
    if (!member) return null;
    if (
      !row.lastUsedAt ||
      Date.now() - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS
    ) {
      await this.prisma.apiToken.update({
        where: { id: row.id },
        data: { lastUsedAt: new Date() },
      });
    }
    return {
      tokenId: row.id,
      userId: row.userId,
      workspaceId: row.workspaceId,
    };
  }
}

function toDto(row: ApiToken): ApiTokenDto {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}
