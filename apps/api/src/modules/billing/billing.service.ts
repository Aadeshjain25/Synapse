import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaymentStatus, type Membership } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import type { PlanDto } from '../plans/plans.dto';
import { PAID_PERIOD_DAYS, PLAN_PRICE_PAISE } from '../plans/plans';
import { PlansService } from '../plans/plans.service';
import type { CreateOrderDto, OrderDto, VerifyPaymentDto } from './billing.dto';
import { RazorpayApi, RazorpayError } from './razorpay.api';
import { validSignature } from './signature';

const DAY_MS = 86_400_000;

/**
 * Razorpay Standard Checkout: the API creates the order (the amount always
 * comes from the plan, never from the browser), the browser pays, and the
 * API verifies the signature before it applies the plan.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayApi,
    private readonly plans: PlansService,
  ) {}

  async createOrder(
    membership: Membership,
    dto: CreateOrderDto,
  ): Promise<OrderDto> {
    this.razorpay.assertEnabled();
    const amount = PLAN_PRICE_PAISE[dto.plan];
    if (!Number.isInteger(amount) || amount < 100) {
      throw new BadRequestException('This plan cannot be bought online.');
    }
    const receipt = `ws_${membership.workspaceId.slice(0, 8)}_${Date.now()}`;

    let order;
    try {
      order = await this.razorpay.createOrder({
        amount,
        currency: 'INR',
        receipt,
        notes: { workspaceId: membership.workspaceId, plan: dto.plan },
      });
    } catch (error) {
      if (error instanceof RazorpayError) {
        // 401 here means our keys are wrong. Not the user's session, so no 401.
        if (error.status === 401) {
          throw new ServiceUnavailableException(
            'Payments are temporarily unavailable. Please try again later.',
          );
        }
        throw new BadGatewayException(
          `The payment provider refused the order: ${error.message}`,
        );
      }
      throw new BadGatewayException(
        'Could not reach the payment provider. Please try again.',
      );
    }

    await this.prisma.payment.create({
      data: {
        workspaceId: membership.workspaceId,
        plan: dto.plan,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        createdById: membership.userId,
      },
    });
    return {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: this.razorpay.keyId,
      plan: dto.plan,
    };
  }

  /**
   * Applies the plan only when the signature matches. Idempotent: verifying
   * the same order twice extends the plan once.
   */
  async verify(
    membership: Membership,
    dto: VerifyPaymentDto,
  ): Promise<PlanDto> {
    this.razorpay.assertEnabled();
    const payment = await this.prisma.payment.findFirst({
      where: {
        orderId: dto.razorpay_order_id,
        workspaceId: membership.workspaceId,
      },
    });
    if (!payment) throw new NotFoundException('Order not found.');

    if (
      !validSignature(
        dto.razorpay_order_id,
        dto.razorpay_payment_id,
        dto.razorpay_signature,
        this.razorpay.keySecret,
      )
    ) {
      throw new BadRequestException(
        'Payment could not be verified. You have not been charged twice; contact us if money left your account.',
      );
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Conditional update: a replay or double submit applies the plan once.
      const { count } = await tx.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.CREATED },
        data: {
          status: PaymentStatus.PAID,
          paymentId: dto.razorpay_payment_id,
          paidAt: now,
        },
      });
      if (count === 0) return;
      const ws = await tx.workspace.findUniqueOrThrow({
        where: { id: membership.workspaceId },
        select: { plan: true, paidUntil: true },
      });
      // Renewing the same plan stacks on the time left; a change starts now.
      const from =
        ws.plan === payment.plan && ws.paidUntil && ws.paidUntil > now
          ? ws.paidUntil
          : now;
      await tx.workspace.update({
        where: { id: membership.workspaceId },
        data: {
          plan: payment.plan,
          paidUntil: new Date(from.getTime() + PAID_PERIOD_DAYS * DAY_MS),
        },
      });
    });
    return this.plans.summary(membership.workspaceId);
  }
}
