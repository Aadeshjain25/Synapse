import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';

import { PrismaService } from '../../core/database/prisma.service';

const VISITOR = /^[0-9a-f-]{8,40}$/i;
const REF = /^[a-z0-9][a-z0-9._-]{0,59}$/i;
/** Our own pages aren't a source of visitors. */
const OWN_HOSTS = /(^|\.)asksynapse\.in$|^localhost$/;

/**
 * Anonymous numbers for the admin page: which public repos people open, what
 * they ask, how the answer went and 👍/👎. No IP addresses, no accounts:
 * the browser sends a random id it made itself. Never fails a request.
 */
@Injectable()
export class PublicEventsService {
  private readonly logger = new Logger(PublicEventsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** The random per-browser id and where the visitor came from. */
  source(req: Request): { visitor: string | null; referrer: string | null } {
    const v = req.header('x-synapse-visitor') ?? '';
    const ref = (req.header('x-synapse-ref') ?? '').trim();
    let referrer = REF.test(ref) ? ref.toLowerCase() : null;
    if (!referrer) {
      try {
        const host = new URL(req.header('referer') ?? '').hostname.replace(
          /^www\./,
          '',
        );
        if (host && !OWN_HOSTS.test(host)) referrer = host.slice(0, 60);
      } catch {
        // No or bad Referer: unknown source.
      }
    }
    return { visitor: VISITOR.test(v) ? v.toLowerCase() : null, referrer };
  }

  async opened(repo: string, req: Request): Promise<void> {
    await this.safe(() =>
      this.prisma.publicEvent.create({
        data: { kind: 'open', repo: repo.toLowerCase(), ...this.source(req) },
      }),
    );
  }

  /** Records a question; returns its id so the page can send 👍/👎 for it. */
  async asked(
    repo: string,
    question: string,
    answer: { aiStatus: string; topFile: string | null },
    req: Request,
  ): Promise<string | null> {
    const row = await this.safe(() =>
      this.prisma.publicEvent.create({
        data: {
          kind: 'ask',
          repo,
          question: question.slice(0, 300),
          aiStatus: answer.aiStatus,
          topFile: answer.topFile?.slice(0, 300) ?? null,
          ...this.source(req),
        },
        select: { id: true },
      }),
    );
    return row?.id ?? null;
  }

  /** 👍 (1) or 👎 (-1) on an answer of this repo; the last vote counts. */
  async vote(repo: string, eventId: string, vote: 1 | -1): Promise<void> {
    await this.safe(() =>
      this.prisma.publicEvent.updateMany({
        where: { id: eventId, repo, kind: 'ask' },
        data: { vote },
      }),
    );
  }

  private async safe<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (error) {
      this.logger.warn(
        `public event not saved: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
