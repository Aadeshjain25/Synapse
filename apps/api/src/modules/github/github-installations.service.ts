import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  GithubInstallation,
  InstallationStatus,
  Membership,
  Repository,
  RepositoryStatus,
  RepositoryVisibility,
  ScanStatus,
  ScanTrigger,
  WorkspaceRole,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { ScansService } from '../scans/scans.service';
import { hasAtLeast } from '../workspaces/workspace-roles';
import type {
  AvailableRepositoryDto,
  ConnectRepositoriesDto,
  InstallationDto,
} from './dto/github.dto';
import { GithubApiError, GithubApiService } from './github-api.service';
import type { GithubRepo } from './github.types';
import { PlansService } from '../plans/plans.service';

@Injectable()
export class GithubInstallationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubApiService,
    private readonly scans: ScansService,
    private readonly plans: PlansService,
  ) {}

  /**
   * Link a GitHub App installation to a workspace — only after proving that
   * (1) the Synapse user is still ADMIN+ in the workspace, and
   * (2) their GitHub account really has access to that installation.
   * Without (2), anyone could paste someone else's installation_id into the
   * callback URL and read their private repositories.
   */
  async link(
    userId: string,
    workspaceId: string,
    installationId: string,
    githubUserToken: string,
  ): Promise<GithubInstallation> {
    const membership = await this.prisma.membership.findUnique({
      where: { userId_workspaceId: { userId, workspaceId } },
    });
    if (!membership || !hasAtLeast(membership.role, WorkspaceRole.ADMIN)) {
      throw new ForbiddenException('You must be an admin of the workspace.');
    }

    const accessible = await this.call(() =>
      this.github.getUserInstallationIds(githubUserToken),
    );
    if (!accessible.includes(installationId)) {
      throw new ForbiddenException(
        'Your GitHub account does not have access to this installation.',
      );
    }

    const existing = await this.prisma.githubInstallation.findUnique({
      where: { installationId },
    });
    if (existing && existing.workspaceId !== workspaceId) {
      throw new ConflictException(
        'This GitHub installation is already connected to another workspace.',
      );
    }

    const details = await this.call(() =>
      this.github.getInstallation(installationId),
    );
    const data = {
      accountLogin: details.account?.login ?? 'unknown',
      accountType: details.account?.type ?? 'unknown',
      status: details.suspended_at
        ? InstallationStatus.SUSPENDED
        : InstallationStatus.ACTIVE,
      suspendedAt: details.suspended_at ? new Date(details.suspended_at) : null,
    };

    return this.prisma.githubInstallation.upsert({
      where: { installationId },
      create: { workspaceId, installationId, ...data },
      update: data,
    });
  }

  async list(workspaceId: string): Promise<InstallationDto[]> {
    const installations = await this.prisma.githubInstallation.findMany({
      where: { workspaceId, status: { not: InstallationStatus.DELETED } },
      orderBy: { createdAt: 'asc' },
    });
    return installations.map((i) => ({
      id: i.id,
      installationId: i.installationId,
      accountLogin: i.accountLogin,
      accountType: i.accountType,
      status: i.status,
      createdAt: i.createdAt,
    }));
  }

  /** Repositories the installation can see, marked if already connected to this workspace. */
  async available(
    workspaceId: string,
    installationDbId: string,
  ): Promise<AvailableRepositoryDto[]> {
    const installation = await this.findActive(workspaceId, installationDbId);
    const repos = await this.call(() =>
      this.github.listInstallationRepos(installation.installationId),
    );

    const connected = await this.prisma.repository.findMany({
      where: {
        workspaceId,
        status: RepositoryStatus.ACTIVE,
        githubRepoId: { in: repos.map((r) => String(r.id)) },
      },
      select: { githubRepoId: true },
    });
    const connectedIds = new Set(connected.map((r) => r.githubRepoId));

    return repos.map((r) => ({
      githubRepoId: String(r.id),
      fullName: r.full_name,
      owner: r.owner.login,
      name: r.name,
      private: r.private,
      defaultBranch: r.default_branch,
      description: r.description,
      htmlUrl: r.html_url,
      connected: connectedIds.has(String(r.id)),
    }));
  }

  /**
   * Connect selected repositories: metadata comes from GitHub (never from the
   * client), each repo is upserted, and a first QUEUED scan is created for it
   * and handed to the scan worker once the transaction commits.
   */
  async connect(
    membership: Membership,
    dto: ConnectRepositoriesDto,
  ): Promise<Repository[]> {
    const installation = await this.findActive(
      membership.workspaceId,
      dto.installationId,
    );
    const repos = await this.call(() =>
      this.github.listInstallationRepos(installation.installationId),
    );
    const byId = new Map(repos.map((r) => [String(r.id), r]));

    const unknown = dto.githubRepoIds.filter((id) => !byId.has(id));
    if (unknown.length > 0) {
      throw new BadRequestException(
        `Not accessible through this installation: ${unknown.join(', ')}`,
      );
    }

    await this.plans.assertGithubRepos(
      membership.workspaceId,
      dto.githubRepoIds.map((id) => ({
        id,
        visibility: this.toRepositoryData(
          byId.get(id) as GithubRepo,
          installation.id,
        ).visibility,
      })),
    );

    // One batch for every repository, then one insert for all their scans.
    const connected = await this.prisma.$transaction(
      dto.githubRepoIds.map((id) => {
        const data = this.toRepositoryData(
          byId.get(id) as GithubRepo,
          installation.id,
        );
        return this.prisma.repository.upsert({
          where: {
            workspaceId_githubRepoId: {
              workspaceId: membership.workspaceId,
              githubRepoId: id,
            },
          },
          create: {
            workspaceId: membership.workspaceId,
            githubRepoId: id,
            ...data,
          },
          update: data,
        });
      }),
    );
    const scans = await this.prisma.scan.createManyAndReturn({
      data: connected.map((repository) => ({
        repositoryId: repository.id,
        branch: repository.defaultBranch,
        status: ScanStatus.QUEUED,
        trigger: ScanTrigger.MANUAL,
        requestedById: membership.userId,
      })),
      select: { id: true },
    });
    await Promise.all(scans.map((scan) => this.scans.enqueue(scan.id)));
    return connected;
  }

  // ─── internals ──────────────────────────────────────────────────────────

  private async findActive(
    workspaceId: string,
    installationDbId: string,
  ): Promise<GithubInstallation> {
    const installation = await this.prisma.githubInstallation.findFirst({
      where: { id: installationDbId, workspaceId },
    });
    if (!installation) throw new NotFoundException('Installation not found.');
    if (installation.status !== InstallationStatus.ACTIVE) {
      throw new ConflictException(
        `This installation is ${installation.status.toLowerCase()} on GitHub.`,
      );
    }
    return installation;
  }

  private toRepositoryData(repo: GithubRepo, installationDbId: string) {
    const visibility =
      repo.visibility === 'internal'
        ? RepositoryVisibility.INTERNAL
        : repo.private
          ? RepositoryVisibility.PRIVATE
          : RepositoryVisibility.PUBLIC;
    return {
      installationId: installationDbId,
      owner: repo.owner.login,
      name: repo.name,
      fullName: repo.full_name,
      description: repo.description,
      defaultBranch: repo.default_branch,
      visibility,
      htmlUrl: repo.html_url,
      status: repo.archived
        ? RepositoryStatus.ARCHIVED
        : RepositoryStatus.ACTIVE,
    };
  }

  /** GitHub failures become 502 Bad Gateway — the problem is upstream, not the client. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof GithubApiError) {
        throw new BadGatewayException(
          `GitHub request failed (${error.status}).`,
        );
      }
      throw error;
    }
  }
}
