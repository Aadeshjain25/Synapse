import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRole, type Membership } from '@prisma/client';

import { PlanDto } from '../plans/plans.dto';
import { CurrentMembership } from '../workspaces/decorators/current-membership.decorator';
import { RequireRole } from '../workspaces/decorators/require-role.decorator';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { WORKSPACE_ID_PARAM } from '../workspaces/workspace-roles';
import { CreateOrderDto, OrderDto, VerifyPaymentDto } from './billing.dto';
import { BillingService } from './billing.service';

@ApiTags('billing')
@ApiBearerAuth()
@ApiNotFoundResponse({
  description: 'Workspace not found or you are not a member.',
})
@ApiForbiddenResponse({ description: 'Only admins can pay for a plan.' })
@ApiServiceUnavailableResponse({ description: 'Online payment is not set up.' })
@UseGuards(WorkspaceAccessGuard)
@ApiParam(WORKSPACE_ID_PARAM)
@Controller('workspaces/:workspaceId/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Post('orders')
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({
    summary: 'Create a Razorpay order for one month of a plan (ADMIN+)',
  })
  @ApiCreatedResponse({ type: OrderDto })
  createOrder(
    @CurrentMembership() membership: Membership,
    @Body() dto: CreateOrderDto,
  ): Promise<OrderDto> {
    return this.billing.createOrder(membership, dto);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @RequireRole(WorkspaceRole.ADMIN)
  @ApiOperation({
    summary: 'Verify a Checkout payment and apply the plan (ADMIN+)',
  })
  @ApiOkResponse({ type: PlanDto })
  @ApiBadRequestResponse({
    description: 'Missing fields or signature mismatch.',
  })
  verify(
    @CurrentMembership() membership: Membership,
    @Body() dto: VerifyPaymentDto,
  ): Promise<PlanDto> {
    return this.billing.verify(membership, dto);
  }
}
