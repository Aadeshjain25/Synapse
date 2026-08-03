import {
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

@Injectable()
export class RepositoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createRepositoryDto: CreateRepositoryDto): Promise<Repository> {
    try {
      return await this.prisma.repository.create({
        data: {
          ...createRepositoryDto,
          fullName: this.buildFullName(
            createRepositoryDto.owner,
            createRepositoryDto.name,
          ),
        },
      });
    } catch (error) {
      this.handleRepositoryWriteError(error);
    }
  }

  async findAll(query: ListRepositoriesQueryDto): Promise<{
    data: Repository[];
    meta: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.RepositoryWhereInput = {
      provider: query.provider,
      status: query.status,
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
        orderBy: {
          createdAt: 'desc',
        },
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

  async update(
    id: string,
    updateRepositoryDto: UpdateRepositoryDto,
  ): Promise<Repository> {
    const existingRepository = await this.findOne(id);

    const nextOwner = updateRepositoryDto.owner ?? existingRepository.owner;
    const nextName = updateRepositoryDto.name ?? existingRepository.name;

    try {
      return await this.prisma.repository.update({
        where: { id },
        data: {
          ...updateRepositoryDto,
          fullName: this.buildFullName(nextOwner, nextName),
        },
      });
    } catch (error) {
      this.handleRepositoryWriteError(error);
    }
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);

    try {
      await this.prisma.repository.delete({
        where: { id },
      });
    } catch (error) {
      this.handleRepositoryWriteError(error);
    }
  }

  private buildFullName(owner: string, name: string): string {
    return `${owner}/${name}`;
  }

  private handleRepositoryWriteError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException(
          'A repository with the same unique identifier already exists.',
        );
      }

      if (error.code === 'P2025') {
        throw new NotFoundException('Repository was not found.');
      }
    }

    throw new InternalServerErrorException(
      'Failed to persist repository changes.',
    );
  }
}
