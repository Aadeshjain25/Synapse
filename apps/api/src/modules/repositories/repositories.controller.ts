import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiBearerAuth,
  ApiTags,
} from '@nestjs/swagger';

import { CreateRepositoryDto } from './dto/create-repository.dto';
import { ListRepositoriesQueryDto } from './dto/list-repositories-query.dto';
import { PaginatedRepositoriesResponseDto } from './dto/paginated-repositories-response.dto';
import { UpdateRepositoryDto } from './dto/update-repository.dto';
import { RepositoryEntity } from './entities/repository.entity';
import { RepositoriesService } from './repositories.service';

@ApiTags('repositories')
@ApiBearerAuth()
@Controller('repositories')
export class RepositoriesController {
  constructor(private readonly repositoriesService: RepositoriesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a repository record' })
  @ApiCreatedResponse({ type: RepositoryEntity })
  @ApiConflictResponse({
    description: 'A repository with the same unique identifier already exists.',
  })
  create(@Body() dto: CreateRepositoryDto): Promise<RepositoryEntity> {
    return this.repositoriesService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List repositories' })
  @ApiOkResponse({ type: PaginatedRepositoriesResponseDto })
  findAll(
    @Query() query: ListRepositoriesQueryDto,
  ): Promise<PaginatedRepositoriesResponseDto> {
    return this.repositoriesService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a repository by id' })
  @ApiOkResponse({ type: RepositoryEntity })
  @ApiNotFoundResponse({ description: 'Repository not found.' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<RepositoryEntity> {
    return this.repositoriesService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a repository' })
  @ApiOkResponse({ type: RepositoryEntity })
  @ApiConflictResponse({
    description: 'A repository with the same unique identifier already exists.',
  })
  @ApiNotFoundResponse({ description: 'Repository not found.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRepositoryDto,
  ): Promise<RepositoryEntity> {
    return this.repositoriesService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a repository' })
  @ApiNoContentResponse({ description: 'Repository deleted successfully.' })
  @ApiNotFoundResponse({ description: 'Repository not found.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.repositoriesService.remove(id);
  }
}
