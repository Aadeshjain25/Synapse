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
import { WORKSPACE_ID_PARAM } from './workspace-roles';
import { WorkspaceRole } from '@prisma/client';

import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentMembership } from './decorators/current-membership.decorator';
import { RequireRole } from './decorators/require-role.decorator';
import {
  CreateWorkspaceDto,
  MemberDto,
  UpdateMemberRoleDto,
  UpdateWorkspaceDto,
  WorkspaceDto,
} from './dto/workspace.dto';
import { WorkspaceAccessGuard } from './guards/workspace-access.guard';
import { WorkspacesService } from './workspaces.service';

/** Routes that are not inside a specific workspace. */
@ApiTags('workspaces')
@ApiBearerAuth()
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  @ApiOperation({ summary: 'Workspaces you belong to' })
  @ApiOkResponse({ type: WorkspaceDto, isArray: true })
  list(@CurrentUser() user: AuthenticatedUser): Promise<WorkspaceDto[]> {
    return this.workspaces.listForUser(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a workspace (you become OWNER)' })
  @ApiCreatedResponse({ type: WorkspaceDto })
  @ApiConflictResponse({ description: 'Slug already taken.' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWorkspaceDto,
  ): Promise<WorkspaceDto> {
    return this.workspaces.create(user.id, dto);
  }
}

/** Routes inside one workspace — every request passes WorkspaceAccessGuard. */
@ApiTags('workspaces')
@ApiBearerAuth()
@ApiNotFoundResponse({
  description: 'Workspace not found or you are not a member.',
})
@ApiForbiddenResponse({ description: 'Your role is too low for this action.' })
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId')
export class WorkspaceController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  @ApiOperation({ summary: 'Workspace details (MEMBER+)' })
  @ApiOkResponse({ type: WorkspaceDto })
  get(@CurrentMembership() membership: Membership): Promise<WorkspaceDto> {
    return this.workspaces.get(membership);
  }

  @Patch()
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({ summary: 'Rename the workspace (ADMIN+)' })
  @ApiOkResponse({ type: WorkspaceDto })
  rename(
    @CurrentMembership() membership: Membership,
    @Body() dto: UpdateWorkspaceDto,
  ): Promise<WorkspaceDto> {
    return this.workspaces.rename(membership, dto);
  }

  @Delete()
  @RequireRole(WorkspaceRole.OWNER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete the workspace and all its data (OWNER)' })
  @ApiNoContentResponse()
  async remove(@CurrentMembership() membership: Membership): Promise<void> {
    await this.workspaces.delete(membership);
  }

  @Get('members')
  @ApiOperation({ summary: 'List members (MEMBER+)' })
  @ApiOkResponse({ type: MemberDto, isArray: true })
  members(@CurrentMembership() membership: Membership): Promise<MemberDto[]> {
    return this.workspaces.listMembers(membership.workspaceId);
  }

  @Patch('members/:userId')
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({
    summary: "Change a member's role (ADMIN+; OWNER changes need OWNER)",
  })
  @ApiOkResponse({ type: MemberDto })
  @ApiConflictResponse({
    description: 'Would leave the workspace without an owner.',
  })
  changeRole(
    @CurrentMembership() membership: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: UpdateMemberRoleDto,
  ): Promise<MemberDto> {
    return this.workspaces.changeRole(membership, userId, dto.role);
  }

  @Delete('members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Remove a member, or leave (your own userId). Removing others needs ADMIN+.',
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: 'Would leave the workspace without an owner.',
  })
  async removeMember(
    @CurrentMembership() membership: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    await this.workspaces.removeMember(membership, userId);
  }
}
