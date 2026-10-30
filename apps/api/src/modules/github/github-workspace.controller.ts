import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '@prisma/client';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import { WorkspaceRole } from '@prisma/client';
import type { Response } from 'express';

import { RepositoryEntity } from '../repositories/entities/repository.entity';
import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { RequireRole } from '../workspaces/decorators/require-role.decorator';
import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import {
  AvailableRepositoryDto,
  ConnectRepositoriesDto,
  InstallationDto,
  InstallUrlDto,
} from './dto/github.dto';
import { GithubApiService } from './github-api.service';
import { GithubInstallationsService } from './github-installations.service';
import {
  GITHUB_NONCE_COOKIE,
  GithubStateService,
} from './github-state.service';

@ApiTags('github')
@ApiBearerAuth()
@ApiServiceUnavailableResponse({
  description: 'GitHub integration not configured.',
})
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/github')
export class GithubWorkspaceController {
  constructor(
    private readonly github: GithubApiService,
    private readonly state: GithubStateService,
    private readonly installations: GithubInstallationsService,
  ) {}

  @Get('install-url')
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({
    summary:
      'Start connecting GitHub (ADMIN+): returns the GitHub App install URL',
  })
  @ApiOkResponse({ type: InstallUrlDto })
  installUrl(
    @CurrentMembership() membership: Membership,
    @Res({ passthrough: true }) res: Response,
  ): InstallUrlDto {
    this.github.assertEnabled();
    const nonce = this.state.newNonce();
    res.cookie(GITHUB_NONCE_COOKIE, nonce, this.state.cookieOptions());
    const state = this.state.sign({
      purpose: 'install',
      nonce,
      userId: membership.userId,
      workspaceId: membership.workspaceId,
    });
    return { url: this.github.installUrl(state) };
  }

  @Get('installations')
  @ApiOperation({
    summary: 'GitHub installations linked to this workspace (MEMBER+)',
  })
  @ApiOkResponse({ type: InstallationDto, isArray: true })
  list(
    @CurrentMembership() membership: Membership,
  ): Promise<InstallationDto[]> {
    return this.installations.list(membership.workspaceId);
  }

  @Get('installations/:installationId/repositories')
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({
    summary:
      'Repositories this installation can access, live from GitHub (ADMIN+)',
  })
  @ApiOkResponse({ type: AvailableRepositoryDto, isArray: true })
  @ApiBadGatewayResponse({ description: 'GitHub request failed.' })
  available(
    @CurrentMembership() membership: Membership,
    @Param('installationId', ParseUUIDPipe) installationId: string,
  ): Promise<AvailableRepositoryDto[]> {
    this.github.assertEnabled();
    return this.installations.available(membership.workspaceId, installationId);
  }

  @Post('repositories')
  @RequireRole(WorkspaceRole.ADMIN)
  @UseGuards(VerifiedEmailGuard)
  @ApiOperation({
    summary:
      'Connect repositories from an installation and queue a first scan (ADMIN+)',
  })
  @ApiCreatedResponse({ type: RepositoryEntity, isArray: true })
  connect(
    @CurrentMembership() membership: Membership,
    @Body() dto: ConnectRepositoriesDto,
  ): Promise<RepositoryEntity[]> {
    this.github.assertEnabled();
    return this.installations.connect(membership, dto);
  }
}
