import { ApiProperty } from '@nestjs/swagger';
import { Plan } from '@prisma/client';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { BUYABLE_PLANS, TEAM_MAX_SEATS, TEAM_MIN_SEATS } from '../plans/plans';

export class CreateOrderDto {
  @ApiProperty({ enum: BUYABLE_PLANS })
  @IsIn(BUYABLE_PLANS)
  plan!: Plan;

  @ApiProperty({
    required: false,
    minimum: TEAM_MIN_SEATS,
    maximum: TEAM_MAX_SEATS,
    description: 'Team only: developers to pay for (₹699 each a month).',
  })
  @ValidateIf((o: CreateOrderDto) => o.plan === Plan.TEAM)
  @IsInt()
  @Min(TEAM_MIN_SEATS)
  @Max(TEAM_MAX_SEATS)
  seats?: number;
}

export class OrderDto {
  @ApiProperty({ example: 'order_Ab12Cd34' }) orderId!: string;
  @ApiProperty({ description: 'In paise.', example: 299900 }) amount!: number;
  @ApiProperty({ example: 'INR' }) currency!: string;
  @ApiProperty({ description: 'Public Razorpay key id for Checkout.' })
  keyId!: string;
  @ApiProperty({ enum: Plan }) plan!: Plan;
  @ApiProperty({ type: Number, nullable: true }) seats!: number | null;
}

export class VerifyPaymentDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  @Matches(/^order_\w+$/)
  razorpay_order_id!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(64)
  @Matches(/^pay_\w+$/)
  razorpay_payment_id!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  @Matches(/^[a-f0-9]+$/)
  razorpay_signature!: string;
}
