import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  Prisma,
  Repository,
  RepositoryStatus,
  RepositoryVisibility,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { CreateRepositoryDto } from './dto/create-repository.dto';
import { RepositoriesService } from './repositories.service';
import { PlansService } from '../plans/plans.service';

const WORKSPACE_ID = '0b5f8f9e-6d4f-4a43-9a8e-0f6a3f2a1c11';
const REPO_ID = '7d1c2b3a-1e2f-4a5b-8c9d-0e1f2a3b4c5d';
const INSTALLATION_ID = '3c9e1f52-8b7a-4d6c-a1e0-5f4b3c2d1e0f';

const makeRepository = (overrides: Partial<Repository> = {}): Repository => ({
  id: REPO_ID,
  workspaceId: WORKSPACE_ID,
  installationId: null,
  githubRepoId: '123456789',
  owner: 'acme-labs',
  name: 'synapse',
  fullName: 'acme-labs/synapse',
  description: null,
  defaultBranch: 'main',
  visibility: RepositoryVisibility.PRIVATE,
  htmlUrl: null,
  status: RepositoryStatus.ACTIVE,
  lastScannedAt: null,
  historySyncedAt: null,
  historySyncError: null,
  historySyncBeatAt: null,
  prBotEnabled: true,
  createdAt: new Date('2026-10-10T00:00:00Z'),
  updatedAt: new Date('2026-10-10T00:00:00Z'),
  ...overrides,
});

/** First argument of the first findMany call, typed. */
const firstFindManyArgs = (mock: jest.Mock) =>
  (mock.mock.calls as unknown[][])[0][0] as {
    where: Prisma.RepositoryWhereInput;
    skip?: number;
    take?: number;
  };

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('db error', {
    code,
    clientVersion: 'test',
  });

describe('RepositoriesService', () => {
  let service: RepositoriesService;

  const prisma = {
    repository: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    githubInstallation: { findFirst: jest.fn() },
    $transaction: jest.fn((operations: Promise<unknown>[]) =>
      Promise.all(operations),
    ),
  };

  const createDto: CreateRepositoryDto = {
    githubRepoId: '123456789',
    owner: 'acme-labs',
    name: 'synapse',
    defaultBranch: 'main',
    visibility: RepositoryVisibility.PRIVATE,
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RepositoriesService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: PlansService,
          useValue: { assertRepositories: jest.fn(), assertPrBot: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(RepositoriesService);
  });

  describe('create', () => {
    it('uses the workspace from the membership and derives fullName', async () => {
      prisma.repository.create.mockResolvedValue(makeRepository());

      await service.create(WORKSPACE_ID, createDto);

      expect(prisma.repository.create).toHaveBeenCalledWith({
        data: {
          ...createDto,
          workspaceId: WORKSPACE_ID,
          fullName: 'acme-labs/synapse',
        },
      });
    });

    it('maps a duplicate repository (P2002) to 409 Conflict', async () => {
      prisma.repository.create.mockRejectedValue(prismaError('P2002'));

      await expect(
        service.create(WORKSPACE_ID, createDto),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('maps a missing workspace (P2003) to 400 Bad Request', async () => {
      prisma.repository.create.mockRejectedValue(prismaError('P2003'));

      await expect(
        service.create(WORKSPACE_ID, createDto),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('installation ownership', () => {
    it('refuses to create with another workspace’s installation', async () => {
      prisma.githubInstallation.findFirst.mockResolvedValue(null);

      await expect(
        service.create(WORKSPACE_ID, {
          ...createDto,
          installationId: INSTALLATION_ID,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.githubInstallation.findFirst).toHaveBeenCalledWith({
        where: { id: INSTALLATION_ID, workspaceId: WORKSPACE_ID },
        select: { id: true },
      });
      expect(prisma.repository.create).not.toHaveBeenCalled();
    });

    it('refuses to move a repository to another workspace’s installation', async () => {
      prisma.repository.findFirst.mockResolvedValue(makeRepository());
      prisma.githubInstallation.findFirst.mockResolvedValue(null);

      await expect(
        service.update(WORKSPACE_ID, REPO_ID, {
          installationId: INSTALLATION_ID,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.repository.update).not.toHaveBeenCalled();
    });

    it('accepts an installation linked to this workspace', async () => {
      prisma.githubInstallation.findFirst.mockResolvedValue({
        id: INSTALLATION_ID,
      });
      prisma.repository.create.mockResolvedValue(makeRepository());

      await service.create(WORKSPACE_ID, {
        ...createDto,
        installationId: INSTALLATION_ID,
      });

      expect(prisma.repository.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('findAll', () => {
    it('always filters by workspace and returns pagination meta', async () => {
      prisma.repository.findMany.mockResolvedValue([makeRepository()]);
      prisma.repository.count.mockResolvedValue(45);

      const result = await service.findAll(WORKSPACE_ID, {
        page: 2,
        limit: 20,
      });

      const args = firstFindManyArgs(prisma.repository.findMany);
      expect(args.where.workspaceId).toBe(WORKSPACE_ID);
      expect(args.skip).toBe(20);
      expect(args.take).toBe(20);
      expect(result.meta).toEqual({
        page: 2,
        limit: 20,
        total: 45,
        totalPages: 3,
      });
    });

    it('adds a case-insensitive search across name, owner and fullName', async () => {
      prisma.repository.findMany.mockResolvedValue([]);
      prisma.repository.count.mockResolvedValue(0);

      const result = await service.findAll(WORKSPACE_ID, { search: '  syn  ' });

      const { where } = firstFindManyArgs(prisma.repository.findMany);
      expect(where.OR).toHaveLength(3);
      expect(where.OR?.[0]).toEqual({
        name: { contains: 'syn', mode: 'insensitive' },
      });
      expect(result.meta.totalPages).toBe(0);
    });
  });

  describe('findOne', () => {
    it('throws 404 when the repository does not exist', async () => {
      prisma.repository.findFirst.mockResolvedValue(null);

      await expect(
        service.findOne(WORKSPACE_ID, REPO_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('scopes the lookup to the workspace (another tenant’s id → 404)', async () => {
      prisma.repository.findFirst.mockResolvedValue(null);

      await expect(
        service.findOne('11111111-2222-4333-8444-555555555555', REPO_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.repository.findFirst).toHaveBeenCalledWith({
        where: {
          id: REPO_ID,
          workspaceId: '11111111-2222-4333-8444-555555555555',
        },
      });
    });
  });

  describe('update', () => {
    it('recomputes fullName when the repository is renamed', async () => {
      prisma.repository.findFirst.mockResolvedValue(makeRepository());
      prisma.repository.update.mockResolvedValue(
        makeRepository({
          name: 'synapse-core',
          fullName: 'acme-labs/synapse-core',
        }),
      );

      await service.update(WORKSPACE_ID, REPO_ID, { name: 'synapse-core' });

      expect(prisma.repository.update).toHaveBeenCalledWith({
        where: { id: REPO_ID },
        data: { name: 'synapse-core', fullName: 'acme-labs/synapse-core' },
      });
    });
  });

  describe('remove', () => {
    it('throws 404 and does not delete when the repository is missing', async () => {
      prisma.repository.findFirst.mockResolvedValue(null);

      await expect(
        service.remove(WORKSPACE_ID, REPO_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.repository.delete).not.toHaveBeenCalled();
    });
  });
});
