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
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '@prisma/client';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import { WorkspaceRole } from '@prisma/client';

import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { RequireRole } from '../workspaces/decorators/require-role.decorator';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { CreateRepositoryDto } from './dto/create-repository.dto';
import { ListRepositoriesQueryDto } from './dto/list-repositories-query.dto';
import { PaginatedRepositoriesResponseDto } from './dto/paginated-repositories-response.dto';
import { UpdateRepositoryDto } from './dto/update-repository.dto';
import { RepositoryEntity } from './entities/repository.entity';
import { RepositoriesService } from './repositories.service';

@ApiTags('repositories')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiNotFoundResponse({
  description: 'Workspace or repository not found (or not yours).',
})
@ApiForbiddenResponse({ description: 'Your role is too low for this action.' })
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/repositories')
export class RepositoriesController {
  constructor(private readonly repositoriesService: RepositoriesService) {}

  @Post()
  @UseGuards(VerifiedEmailGuard)
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({ summary: 'Connect a repository (ADMIN+)' })
  @ApiCreatedResponse({ type: RepositoryEntity })
  @ApiConflictResponse({ description: 'Already connected to this workspace.' })
  create(
    @CurrentMembership() membership: Membership,
    @Body() dto: CreateRepositoryDto,
  ): Promise<RepositoryEntity> {
    return this.repositoriesService.create(membership.workspaceId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List repositories (MEMBER+)' })
  @ApiOkResponse({ type: PaginatedRepositoriesResponseDto })
  findAll(
    @CurrentMembership() membership: Membership,
    @Query() query: ListRepositoriesQueryDto,
  ): Promise<PaginatedRepositoriesResponseDto> {
    return this.repositoriesService.findAll(membership.workspaceId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a repository (MEMBER+)' })
  @ApiOkResponse({ type: RepositoryEntity })
  findOne(
    @CurrentMembership() membership: Membership,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RepositoryEntity> {
    return this.repositoriesService.findOne(membership.workspaceId, id);
  }

  @Patch(':id')
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({ summary: 'Update a repository (ADMIN+)' })
  @ApiOkResponse({ type: RepositoryEntity })
  update(
    @CurrentMembership() membership: Membership,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRepositoryDto,
  ): Promise<RepositoryEntity> {
    return this.repositoriesService.update(membership.workspaceId, id, dto);
  }

  @Delete(':id')
  @RequireRole(WorkspaceRole.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect a repository (ADMIN+)' })
  @ApiNoContentResponse()
  async remove(
    @CurrentMembership() membership: Membership,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.repositoriesService.remove(membership.workspaceId, id);
  }
}
