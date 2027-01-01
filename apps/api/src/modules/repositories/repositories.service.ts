import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Repository } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { CreateRepositoryDto } from './dto/create-repository.dto';
import { ListRepositoriesQueryDto } from './dto/list-repositories-query.dto';
import { UpdateRepositoryDto } from './dto/update-repository.dto';
import { PlansService } from '../plans/plans.service';

export interface PaginatedRepositories {
  data: Repository[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

/**
 * Every method takes the workspaceId (from the verified membership) and every
 * query filters by it — a repository id from another workspace behaves
 * exactly like one that doesn't exist (404).
 */
@Injectable()
export class RepositoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: PlansService,
  ) {}

  async create(
    workspaceId: string,
    dto: CreateRepositoryDto,
  ): Promise<Repository> {
    await this.assertOwnInstallation(workspaceId, dto.installationId);
    await this.plans.assertRepositories(workspaceId, [dto.visibility]);
    try {
      return await this.prisma.repository.create({
        data: {
          ...dto,
          workspaceId,
          fullName: this.buildFullName(dto.owner, dto.name),
        },
      });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async findAll(
    workspaceId: string,
    query: ListRepositoriesQueryDto,
  ): Promise<PaginatedRepositories> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.RepositoryWhereInput = {
      workspaceId,
      status: query.status,
      visibility: query.visibility,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { owner: { contains: search, mode: 'insensitive' } },
              { fullName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.repository.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.repository.count({ where }),
    ]);

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async findOne(workspaceId: string, id: string): Promise<Repository> {
    const repository = await this.prisma.repository.findFirst({
      where: { id, workspaceId },
    });

    if (!repository) {
      throw new NotFoundException(`Repository '${id}' was not found.`);
    }

    return repository;
  }

  async update(
    workspaceId: string,
    id: string,
    dto: UpdateRepositoryDto,
  ): Promise<Repository> {
    const existing = await this.findOne(workspaceId, id);
    await this.assertOwnInstallation(workspaceId, dto.installationId);
    if (dto.prBotEnabled === true) await this.plans.assertPrBot(existing);
    const owner = dto.owner ?? existing.owner;
    const name = dto.name ?? existing.name;

    try {
      return await this.prisma.repository.update({
        where: { id: existing.id },
        data: { ...dto, fullName: this.buildFullName(owner, name) },
      });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async remove(workspaceId: string, id: string): Promise<void> {
    const existing = await this.findOne(workspaceId, id);

    try {
      await this.prisma.repository.delete({ where: { id: existing.id } });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  /**
   * A repository is read with its installation's GitHub token, so it may only
   * point at an installation linked to this workspace. Another workspace's id
   * gets the same answer as one that doesn't exist.
   */
  private async assertOwnInstallation(
    workspaceId: string,
    installationId: string | null | undefined,
  ): Promise<void> {
    if (!installationId) return;
    const own = await this.prisma.githubInstallation.findFirst({
      where: { id: installationId, workspaceId },
      select: { id: true },
    });
    if (!own) {
      throw new BadRequestException(
        'The referenced installation does not exist.',
      );
    }
  }

  private buildFullName(owner: string, name: string): string {
    return `${owner}/${name}`;
  }

  private handleWriteError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      switch (error.code) {
        case 'P2002': // unique constraint (workspaceId, githubRepoId)
          throw new ConflictException(
            'This GitHub repository is already connected to the workspace.',
          );
        case 'P2003': // foreign key: installation doesn't exist
          throw new BadRequestException(
            'The referenced installation does not exist.',
          );
        case 'P2025':
          throw new NotFoundException('Repository was not found.');
      }
    }

    throw new InternalServerErrorException(
      'Failed to persist repository changes.',
    );
  }
}
