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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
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
  AcceptInvitationDto,
  CreatedInvitationDto,
  CreateInvitationDto,
  InvitationDto,
} from './dto/workspace.dto';
import { WorkspaceAccessGuard } from './guards/workspace-access.guard';
import { InvitationsService } from './invitations.service';

@ApiTags('invitations')
@ApiBearerAuth()
@UseGuards(WorkspaceAccessGuard)
@RequireRole(WorkspaceRole.ADMIN)
@ApiNotFoundResponse({
  description: 'Workspace not found or you are not a member.',
})
@ApiForbiddenResponse({ description: 'Requires ADMIN or OWNER.' })
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/invitations')
export class WorkspaceInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @ApiOperation({
    summary: 'Invite someone by email (ADMIN+). Returns the accept link.',
  })
  @ApiCreatedResponse({ type: CreatedInvitationDto })
  @ApiConflictResponse({ description: 'Already a member.' })
  create(
    @CurrentMembership() membership: Membership,
    @Body() dto: CreateInvitationDto,
  ): Promise<CreatedInvitationDto> {
    return this.invitations.create(membership, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Pending invitations (ADMIN+)' })
  @ApiOkResponse({ type: InvitationDto, isArray: true })
  list(@CurrentMembership() membership: Membership): Promise<InvitationDto[]> {
    return this.invitations.listPending(membership.workspaceId);
  }

  @Delete(':invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke a pending invitation (ADMIN+)' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentMembership() membership: Membership,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ): Promise<void> {
    await this.invitations.revoke(membership.workspaceId, invitationId);
  }
}

@ApiTags('invitations')
@ApiBearerAuth()
@Controller('invitations')
export class InvitationAcceptController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept an invitation (must be logged in with the invited email)',
  })
  @ApiOkResponse({ description: '{ workspaceId, role }' })
  @ApiForbiddenResponse({ description: 'Logged in with a different email.' })
  @ApiGoneResponse({ description: 'Expired, revoked or already used.' })
  @ApiConflictResponse({ description: 'Already a member.' })
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptInvitationDto,
  ): Promise<{ workspaceId: string; role: WorkspaceRole }> {
    return this.invitations.accept(user.id, dto.token);
  }
}
