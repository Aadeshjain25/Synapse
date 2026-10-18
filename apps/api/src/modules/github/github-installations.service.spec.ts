import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { Membership } from '@prisma/client';
import { InstallationStatus, ScanStatus, WorkspaceRole } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { ScansService } from '../scans/scans.service';
import { GithubApiService } from './github-api.service';
import { GithubInstallationsService } from './github-installations.service';
import type { GithubRepo } from './github.types';
import { PlansService } from '../plans/plans.service';

const admin = (role: WorkspaceRole = WorkspaceRole.ADMIN): Membership => ({
  id: 'm-1',
  userId: 'u-1',
  workspaceId: 'w-1',
  role,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const ghRepo = (
  id: number,
  overrides: Partial<GithubRepo> = {},
): GithubRepo => ({
  id,
  name: `repo-${id}`,
  full_name: `acme/repo-${id}`,
  owner: { login: 'acme' },
  private: true,
  default_branch: 'main',
  description: null,
  html_url: `https://github.com/acme/repo-${id}`,
  archived: false,
  ...overrides,
});

describe('GithubInstallationsService', () => {
  const prisma = {
    membership: { findUnique: jest.fn() },
    githubInstallation: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      upsert: jest.fn(),
    },
    repository: { upsert: jest.fn(), findMany: jest.fn() },
    scan: { createManyAndReturn: jest.fn() },
    $transaction: jest.fn(),
  };
  const github = {
    getUserInstallationIds: jest.fn(),
    getInstallation: jest.fn(),
    listInstallationRepos: jest.fn(),
  };
  const scans = { enqueue: jest.fn() };
  const service = new GithubInstallationsService(
    prisma as unknown as PrismaService,
    github as unknown as GithubApiService,
    scans as unknown as ScansService,
    { assertGithubRepos: jest.fn() } as unknown as PlansService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    // Array form (a batch) or callback form (interactive transaction).
    prisma.$transaction.mockImplementation(
      (arg: unknown[] | ((tx: typeof prisma) => unknown)) =>
        Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
    );
  });

  describe('link', () => {
    it('refuses when the Synapse user is not an admin of the workspace', async () => {
      prisma.membership.findUnique.mockResolvedValue(
        admin(WorkspaceRole.MEMBER),
      );

      await expect(
        service.link('u-1', 'w-1', '42', 'gho_x'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(github.getUserInstallationIds).not.toHaveBeenCalled();
    });

    it("refuses when the user's GitHub account can't access that installation (hijack attempt)", async () => {
      prisma.membership.findUnique.mockResolvedValue(admin());
      github.getUserInstallationIds.mockResolvedValue(['7', '8']);

      await expect(
        service.link('u-1', 'w-1', '42', 'gho_x'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.githubInstallation.upsert).not.toHaveBeenCalled();
    });

    it('refuses an installation already linked to another workspace', async () => {
      prisma.membership.findUnique.mockResolvedValue(admin());
      github.getUserInstallationIds.mockResolvedValue(['42']);
      prisma.githubInstallation.findUnique.mockResolvedValue({
        workspaceId: 'w-other',
      });

      await expect(
        service.link('u-1', 'w-1', '42', 'gho_x'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('links with the account details from GitHub', async () => {
      prisma.membership.findUnique.mockResolvedValue(
        admin(WorkspaceRole.OWNER),
      );
      github.getUserInstallationIds.mockResolvedValue(['42']);
      prisma.githubInstallation.findUnique.mockResolvedValue(null);
      github.getInstallation.mockResolvedValue({
        id: 42,
        account: { id: 1, login: 'Aadeshjain25', type: 'User' },
        suspended_at: null,
      });

      await service.link('u-1', 'w-1', '42', 'gho_x');

      expect(prisma.githubInstallation.upsert).toHaveBeenCalledWith({
        where: { installationId: '42' },
        create: expect.objectContaining({
          workspaceId: 'w-1',
          installationId: '42',
          accountLogin: 'Aadeshjain25',
          status: InstallationStatus.ACTIVE,
        }) as unknown,
        update: expect.objectContaining({
          accountLogin: 'Aadeshjain25',
        }) as unknown,
      });
    });
  });

  describe('connect', () => {
    beforeEach(() => {
      prisma.githubInstallation.findFirst.mockResolvedValue({
        id: 'gi-1',
        installationId: '42',
        status: InstallationStatus.ACTIVE,
      });
      github.listInstallationRepos.mockResolvedValue([
        ghRepo(1),
        ghRepo(2, { private: false }),
      ]);
      prisma.repository.upsert.mockImplementation(
        ({
          create,
        }: {
          create: { githubRepoId: string; defaultBranch: string };
        }) => Promise.resolve({ id: `r-${create.githubRepoId}`, ...create }),
      );
      prisma.scan.createManyAndReturn.mockImplementation(
        ({ data }: { data: { repositoryId: string }[] }) =>
          Promise.resolve(
            data.map((d) => ({ id: d.repositoryId.replace('r-', 's-') })),
          ),
      );
    });

    it('rejects repository ids the installation cannot see', async () => {
      await expect(
        service.connect(admin(), {
          installationId: 'gi-1',
          githubRepoIds: ['1', '999'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.repository.upsert).not.toHaveBeenCalled();
    });

    it('uses GitHub metadata (not client input) and queues a first scan per repo', async () => {
      const result = await service.connect(admin(), {
        installationId: 'gi-1',
        githubRepoIds: ['2'],
      });

      expect(result).toHaveLength(1);
      expect(prisma.repository.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            workspaceId_githubRepoId: { workspaceId: 'w-1', githubRepoId: '2' },
          },
          create: expect.objectContaining({
            fullName: 'acme/repo-2',
            visibility: 'PUBLIC',
            installationId: 'gi-1',
          }) as unknown,
        }),
      );
      expect(prisma.scan.createManyAndReturn).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            repositoryId: 'r-2',
            status: ScanStatus.QUEUED,
            requestedById: 'u-1',
          }),
        ],
        select: { id: true },
      });
      // handed to the worker only after the transaction committed
      expect(scans.enqueue).toHaveBeenCalledWith('s-2');
    });

    it('refuses a suspended installation (409)', async () => {
      prisma.githubInstallation.findFirst.mockResolvedValue({
        id: 'gi-1',
        installationId: '42',
        status: InstallationStatus.SUSPENDED,
      });

      await expect(
        service.connect(admin(), {
          installationId: 'gi-1',
          githubRepoIds: ['1'],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
