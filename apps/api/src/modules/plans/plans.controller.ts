import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Membership } from '@prisma/client';

import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import { PlanDto } from './plans.dto';
import { PlansService } from './plans.service';

@ApiTags('plans')
@ApiBearerAuth()
@ApiNotFoundResponse({
  description: 'Workspace not found or you are not a member.',
})
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/plan')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @ApiOperation({ summary: 'Plan, limits and this month’s usage (MEMBER+)' })
  @ApiOkResponse({ type: PlanDto })
  get(@CurrentMembership() membership: Membership): Promise<PlanDto> {
    return this.plans.summary(membership.workspaceId);
  }
}
