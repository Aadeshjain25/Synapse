import { ApiProperty } from '@nestjs/swagger';
import { Plan } from '@prisma/client';

export class PlanLimitsDto {
  @ApiProperty({ example: 10 }) developers!: number;
  @ApiProperty({
    example: 5,
    description:
      'Repositories (non-public ones only when publicRepositories > 0).',
  })
  repositories!: number;
  @ApiProperty({
    example: 2,
    description:
      'Public repositories allowed on their own (Free). 0: they count as repositories.',
  })
  publicRepositories!: number;
  @ApiProperty({ example: 2000 }) briefsPerMonth!: number;
  @ApiProperty({ example: 5000 }) aiChecksPerMonth!: number;
  @ApiProperty({ example: true, description: 'PR bot on every repository.' })
  prBot!: boolean;
  @ApiProperty({ example: true, description: 'PR bot on public repositories.' })
  prBotPublic!: boolean;
}

export class PlanUsageDto {
  @ApiProperty({ description: 'Members plus pending invitations.' })
  developers!: number;
  @ApiProperty({ description: 'What counts against limits.repositories.' })
  repositories!: number;
  @ApiProperty({ description: 'Connected public repositories.' })
  publicRepositories!: number;
  @ApiProperty({ description: 'plan_change calls this month (UTC).' })
  briefs!: number;
  @ApiProperty({ description: 'AI-checked answers this month (UTC).' })
  aiChecks!: number;
}

export class ScheduledPlanDto {
  @ApiProperty({ enum: Plan }) plan!: Plan;
  @ApiProperty({ type: Number, nullable: true, description: 'Team seats.' })
  seats!: number | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  startsAt!: string | null;
}

export class PlanDto {
  @ApiProperty({ enum: Plan, description: 'The plan in effect right now.' })
  plan!: Plan;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Paid Team seats (developers); null on other plans.',
  })
  seats!: number | null;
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
    type: ScheduledPlanDto,
    nullable: true,
    description:
      'A cheaper plan already paid for, starting when this period ends.',
  })
  scheduled!: ScheduledPlanDto | null;
  @ApiProperty({
    format: 'date-time',
    description: 'When monthly usage resets.',
  })
  resetsAt!: string;
}
