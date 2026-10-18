import { ApiProperty } from '@nestjs/swagger';
import { Plan } from '@prisma/client';
import { IsIn, IsString, Matches, MaxLength } from 'class-validator';

export class CreateOrderDto {
  @ApiProperty({ enum: [Plan.PRO, Plan.TEAM, Plan.GROWTH] })
  @IsIn([Plan.PRO, Plan.TEAM, Plan.GROWTH])
  plan!: Plan;
}

export class OrderDto {
  @ApiProperty({ example: 'order_Ab12Cd34' }) orderId!: string;
  @ApiProperty({ description: 'In paise.', example: 299900 }) amount!: number;
  @ApiProperty({ example: 'INR' }) currency!: string;
  @ApiProperty({ description: 'Public Razorpay key id for Checkout.' })
  keyId!: string;
  @ApiProperty({ enum: Plan }) plan!: Plan;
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
