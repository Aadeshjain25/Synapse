import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Membership } from '@prisma/client';

import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import {
  ApiTokenDto,
  CreateApiTokenDto,
  CreatedApiTokenDto,
} from './api-tokens.dto';
import { ApiTokensService } from './api-tokens.service';

@ApiTags('api-tokens')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/api-tokens')
export class ApiTokensController {
  constructor(private readonly tokens: ApiTokensService) {}

  @Get()
  @ApiOperation({ summary: 'My tokens for AI agents in this workspace' })
  @ApiOkResponse({ type: ApiTokenDto, isArray: true })
  list(@CurrentMembership() membership: Membership): Promise<ApiTokenDto[]> {
    return this.tokens.list(membership.workspaceId, membership.userId);
  }

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create a token for Claude Code / Cursor (shown once)',
  })
  @ApiCreatedResponse({ type: CreatedApiTokenDto })
  create(
    @CurrentMembership() membership: Membership,
    @Body() dto: CreateApiTokenDto,
  ): Promise<CreatedApiTokenDto> {
    return this.tokens.create(
      membership.workspaceId,
      membership.userId,
      dto.name,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke one of my tokens' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentMembership() membership: Membership,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.tokens.revoke(membership.workspaceId, membership.userId, id);
  }
}
