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

export interface PaginatedRepositories {
  data: Repository[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

@Injectable()
export class RepositoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateRepositoryDto): Promise<Repository> {
    try {
      return await this.prisma.repository.create({
        data: { ...dto, fullName: this.buildFullName(dto.owner, dto.name) },
      });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async findAll(
    query: ListRepositoriesQueryDto,
  ): Promise<PaginatedRepositories> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.RepositoryWhereInput = {
      workspaceId: query.workspaceId,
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

  async findOne(id: string): Promise<Repository> {
    const repository = await this.prisma.repository.findUnique({
      where: { id },
    });

    if (!repository) {
      throw new NotFoundException(`Repository '${id}' was not found.`);
    }

    return repository;
  }

  async update(id: string, dto: UpdateRepositoryDto): Promise<Repository> {
    const existing = await this.findOne(id);
    const owner = dto.owner ?? existing.owner;
    const name = dto.name ?? existing.name;

    try {
      return await this.prisma.repository.update({
        where: { id },
        data: { ...dto, fullName: this.buildFullName(owner, name) },
      });
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);

    try {
      await this.prisma.repository.delete({ where: { id } });
    } catch (error) {
      this.handleWriteError(error);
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
        case 'P2003': // foreign key: workspace or installation doesn't exist
          throw new BadRequestException(
            'The referenced workspace or installation does not exist.',
          );
        case 'P2025': // record to update/delete not found
          throw new NotFoundException('Repository was not found.');
      }
    }

    throw new InternalServerErrorException(
      'Failed to persist repository changes.',
    );
  }
}
