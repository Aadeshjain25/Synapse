import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InstallationStatus, Prisma, RepositoryStatus } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';

import type { GithubConfig } from '../../config/github.config';
import { PrismaService } from '../../core/database/prisma.service';

interface InstallationEvent {
  action: string;
  installation: { id: number };
}

interface InstallationRepositoriesEvent extends InstallationEvent {
  repositories_added?: { id: number }[];
  repositories_removed?: { id: number }[];
}

export type WebhookResult = 'processed' | 'duplicate' | 'ignored';

@Injectable()
export class GithubWebhooksService {
  private readonly logger = new Logger(GithubWebhooksService.name);
  private readonly secret: string;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.secret =
      configService.getOrThrow<GithubConfig>('github').webhookSecret;
  }

  /**
   * GitHub signs the exact raw body: X-Hub-Signature-256 = "sha256=" + HMAC(secret, body).
   * Compared in constant time so the signature can't be guessed byte by byte.
   */
  verifySignature(
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): void {
    if (!this.secret || !rawBody || !signature?.startsWith('sha256=')) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
    const expected = Buffer.from(
      'sha256=' +
        createHmac('sha256', this.secret).update(rawBody).digest('hex'),
    );
    const received = Buffer.from(signature);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
  }

  /**
   * Idempotent: the delivery id is claimed first (primary key). A retry of the
   * same delivery hits the unique constraint and is skipped. If processing
   * fails, the claim is released so GitHub's retry can try again.
   */
  async handle(
    deliveryId: string,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<WebhookResult> {
    const action = typeof payload.action === 'string' ? payload.action : null;

    try {
      await this.prisma.githubWebhookDelivery.create({
        data: { id: deliveryId, event, action },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'duplicate';
      }
      throw error;
    }

    try {
      const handled = await this.dispatch(event, payload);
      await this.prisma.githubWebhookDelivery.update({
        where: { id: deliveryId },
        data: { processedAt: new Date() },
      });
      return handled ? 'processed' : 'ignored';
    } catch (error) {
      await this.prisma.githubWebhookDelivery.delete({
        where: { id: deliveryId },
      });
      throw error;
    }
  }

  private dispatch(
    event: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    switch (event) {
      case 'installation':
        return this.onInstallation(payload as unknown as InstallationEvent);
      case 'installation_repositories':
        return this.onInstallationRepositories(
          payload as unknown as InstallationRepositoriesEvent,
        );
      default:
        return Promise.resolve(false);
    }
  }

  private async onInstallation(event: InstallationEvent): Promise<boolean> {
    const installation = await this.findLinked(event.installation.id);
    if (!installation) return false;

    const transitions: Record<
      string,
      | {
          status: InstallationStatus;
          repos: RepositoryStatus;
          suspendedAt: Date | null;
        }
      | undefined
    > = {
      deleted: {
        status: InstallationStatus.DELETED,
        repos: RepositoryStatus.DISCONNECTED,
        suspendedAt: null,
      },
      suspend: {
        status: InstallationStatus.SUSPENDED,
        repos: RepositoryStatus.DISCONNECTED,
        suspendedAt: new Date(),
      },
      unsuspend: {
        status: InstallationStatus.ACTIVE,
        repos: RepositoryStatus.ACTIVE,
        suspendedAt: null,
      },
    };
    const next = transitions[event.action];
    if (!next) return false;

    await this.prisma.$transaction([
      this.prisma.githubInstallation.update({
        where: { id: installation.id },
        data: { status: next.status, suspendedAt: next.suspendedAt },
      }),
      this.prisma.repository.updateMany({
        where: {
          installationId: installation.id,
          status: { not: RepositoryStatus.ARCHIVED },
        },
        data: { status: next.repos },
      }),
    ]);
    this.logger.log(
      `Installation ${installation.installationId} ${event.action} → ${next.status}`,
    );
    return true;
  }

  private async onInstallationRepositories(
    event: InstallationRepositoriesEvent,
  ): Promise<boolean> {
    const installation = await this.findLinked(event.installation.id);
    if (!installation) return false;

    const removed = (event.repositories_removed ?? []).map((r) => String(r.id));
    const added = (event.repositories_added ?? []).map((r) => String(r.id));

    await this.prisma.$transaction([
      // Access revoked → keep history but mark disconnected
      this.prisma.repository.updateMany({
        where: {
          installationId: installation.id,
          githubRepoId: { in: removed },
        },
        data: { status: RepositoryStatus.DISCONNECTED },
      }),
      // Access granted again → previously connected repos come back
      this.prisma.repository.updateMany({
        where: {
          installationId: installation.id,
          githubRepoId: { in: added },
          status: RepositoryStatus.DISCONNECTED,
        },
        data: { status: RepositoryStatus.ACTIVE },
      }),
    ]);
    return true;
  }

  private findLinked(githubInstallationId: number) {
    return this.prisma.githubInstallation.findUnique({
      where: { installationId: String(githubInstallationId) },
    });
  }
}
