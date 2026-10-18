import { ApiProperty } from '@nestjs/swagger';
import { Plan } from '@prisma/client';

export class PlanLimitsDto {
  @ApiProperty({ example: 10 }) developers!: number;
  @ApiProperty({ example: 5 }) repositories!: number;
  @ApiProperty({ example: 2000 }) briefsPerMonth!: number;
  @ApiProperty({ example: true }) prBot!: boolean;
}

export class PlanUsageDto {
  @ApiProperty({ description: 'Members plus pending invitations.' })
  developers!: number;
  @ApiProperty() repositories!: number;
  @ApiProperty({ description: 'plan_change calls this month (UTC).' })
  briefs!: number;
}

export class PlanDto {
  @ApiProperty({ enum: Plan, description: 'The plan in effect right now.' })
  plan!: Plan;
  @ApiProperty({ enum: Plan, description: 'The plan the workspace pays for.' })
  paidPlan!: Plan;
  @ApiProperty({ description: 'The free Team trial is running.' })
  trial!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  trialEndsAt!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: 'End of the paid period (null: no end date).',
  })
  paidUntil!: string | null;
  @ApiProperty({ type: PlanLimitsDto }) limits!: PlanLimitsDto;
  @ApiProperty({ type: PlanUsageDto }) usage!: PlanUsageDto;
  @ApiProperty({
    format: 'date-time',
    description: 'When monthly usage resets.',
  })
  resetsAt!: string;
}
