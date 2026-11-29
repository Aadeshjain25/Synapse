import {
  BadGatewayException,
  BadRequestException,
  Logger,
  UnauthorizedException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  Optional,
} from '@nestjs/common';
import {
  Plan,
  PaymentStatus,
  type Membership,
  type Payment,
} from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import type { PlanDto } from '../plans/plans.dto';
import { applyPayment, PLAN_LABEL, priceOf } from '../plans/plans';
import { PlansService } from '../plans/plans.service';
import type { CreateOrderDto, OrderDto, VerifyPaymentDto } from './billing.dto';
import { RazorpayApi, RazorpayError } from './razorpay.api';
import { validSignature, validWebhookSignature } from './signature';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * Razorpay Standard Checkout: the API creates the order (the amount always
 * comes from the plan, never from the browser), the browser pays, and the
 * API verifies the signature before it applies the plan.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayApi,
    private readonly plans: PlansService,
    @Optional() private readonly notify?: NotificationsService,
  ) {}

  async createOrder(
    membership: Membership,
    dto: CreateOrderDto,
  ): Promise<OrderDto> {
    this.razorpay.assertEnabled();
    const seats = dto.plan === Plan.TEAM ? (dto.seats ?? null) : null;
    const amount = priceOf(dto.plan, seats);
    if (!Number.isInteger(amount) || amount < 100) {
      throw new BadRequestException('This plan cannot be bought online.');
    }
    // Paying for fewer developers than the workspace has would lock them out.
    const members = await this.plans.developerCount(membership.workspaceId);
    const covers = seats ?? (dto.plan === Plan.PRO ? 1 : Infinity);
    if (members > covers) {
      throw new BadRequestException(
        dto.plan === Plan.TEAM
          ? `This workspace has ${members} developers (counting pending invitations). Pay for at least ${members} seats, or remove members first.`
          : `${PLAN_LABEL[dto.plan]} is for one developer and this workspace has ${members} (counting pending invitations). Choose Team, or remove members first.`,
      );
    }
    // One cheaper plan can wait for the current one to end; not two.
    const ws = await this.prisma.workspace.findUnique({
      where: { id: membership.workspaceId },
      select: { nextPlan: true, nextSeats: true, nextPaidUntil: true },
    });
    if (
      ws?.nextPlan &&
      (ws.nextPlan !== dto.plan || (ws.nextSeats ?? null) !== seats) &&
      ws.nextPaidUntil &&
      ws.nextPaidUntil > new Date() &&
      amount < priceOf(ws.nextPlan, ws.nextSeats)
    ) {
      throw new BadRequestException(
        'A plan change is already scheduled for when this period ends. Write to support@asksynapse.in to change it.',
      );
    }
    const receipt = `ws_${membership.workspaceId.slice(0, 8)}_${Date.now()}`;

    let order;
    try {
      order = await this.razorpay.createOrder({
        amount,
        currency: 'INR',
        receipt,
        notes: {
          workspaceId: membership.workspaceId,
          plan: dto.plan,
          ...(seats ? { seats: String(seats) } : {}),
        },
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
        seats,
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
      seats,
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

    await this.applyPaid(payment, dto.razorpay_payment_id);
    return this.plans.summary(membership.workspaceId);
  }

  /**
   * Razorpay calls this directly when a payment is captured, so the plan is
   * applied even if the buyer closed the tab before the browser verified it.
   * Unknown orders and other events are acknowledged and ignored.
   */
  async webhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    body: Record<string, unknown>,
  ): Promise<'applied' | 'ignored'> {
    const secret = this.razorpay.webhookSecret;
    if (!secret) {
      throw new ServiceUnavailableException('Webhook secret is not set.');
    }
    if (
      !rawBody ||
      !signature ||
      !validWebhookSignature(rawBody, signature, secret)
    ) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
    const event = typeof body.event === 'string' ? body.event : '';
    if (event !== 'payment.captured' && event !== 'order.paid') {
      return 'ignored';
    }
    const payload = (body.payload ?? {}) as {
      payment?: { entity?: { id?: string; order_id?: string } };
    };
    const entity = payload.payment?.entity;
    if (!entity?.id || !entity.order_id) return 'ignored';

    const payment = await this.prisma.payment.findUnique({
      where: { orderId: entity.order_id },
    });
    if (!payment) {
      this.logger.warn(`Webhook for unknown order ${entity.order_id}`);
      return 'ignored';
    }
    await this.applyPaid(payment, entity.id);
    return 'applied';
  }

  /**
   * Marks the payment PAID and extends the plan by one period. Idempotent:
   * the browser verify and the webhook can both arrive; only the first counts.
   */
  private async applyPaid(payment: Payment, paymentId: string): Promise<void> {
    const now = new Date();
    const applied = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.CREATED },
        data: { status: PaymentStatus.PAID, paymentId, paidAt: now },
      });
      if (count === 0) return false;
      const ws = await tx.workspace.findUniqueOrThrow({
        where: { id: payment.workspaceId },
        select: {
          plan: true,
          paidUntil: true,
          seats: true,
          nextPlan: true,
          nextSeats: true,
          nextPaidUntil: true,
        },
      });
      // Same plan stacks; dearer starts now with credit; cheaper waits its turn.
      await tx.workspace.update({
        where: { id: payment.workspaceId },
        data: applyPayment(
          ws,
          { plan: payment.plan, seats: payment.seats },
          now,
        ),
      });
      return true;
    });
    if (applied) void this.notify?.paymentReceipt(payment.id);
  }
}
