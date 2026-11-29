import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from '../src/core/database/prisma.service';
import type { AuthResponseDto } from '../src/modules/auth/dto/auth-response.dto';
import {
  RazorpayApi,
  RazorpayError,
} from '../src/modules/billing/razorpay.api';
import type { WorkspaceDto } from '../src/modules/workspaces/dto/workspace.dto';
import { createTestApp } from './utils/create-test-app';

describe('Billing (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let razorpay: RazorpayApi;
  const email = `billing-${randomUUID().slice(0, 8)}@synapse.test`;
  let jwt = '';
  let ws = '';
  let n = 0;

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${jwt}` });
  const sign = (order: string, pay: string) =>
    createHmac('sha256', 'e2e_secret').update(`${order}|${pay}`).digest('hex');
  const order = async (plan = 'TEAM', seats: number | undefined = 3) => {
    const res = await http()
      .post(`/api/v1/workspaces/${ws}/billing/orders`)
      .set(auth())
      .send(plan === 'TEAM' ? { plan, seats } : { plan })
      .expect(201);
    return res.body as {
      orderId: string;
      amount: number;
      currency: string;
      keyId: string;
    };
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    razorpay = app.get(RazorpayApi);
    jest.spyOn(razorpay, 'createOrder').mockImplementation((input) =>
      Promise.resolve({
        id: `order_E2e${++n}`,
        amount: input.amount,
        currency: input.currency,
        receipt: input.receipt,
        status: 'created',
      }),
    );
    const res = await http()
      .post('/api/v1/auth/signup')
      .send({ email, password: 'e2e-password-123', name: 'billing' })
      .expect(201);
    jwt = (res.body as AuthResponseDto).accessToken;
    const list = await http().get('/api/v1/workspaces').set(auth());
    ws = (list.body as WorkspaceDto[])[0].id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: ws } });
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  it('creates an order at the plan price, never a price from the browser', async () => {
    const o = await order('TEAM', 3);
    expect(o).toMatchObject({
      amount: 209700,
      currency: 'INR',
      keyId: 'rzp_test_e2e',
      seats: 3,
    });
    expect(JSON.stringify(o)).not.toContain('e2e_secret');
    expect((await order('TEAM', 12)).amount).toBe(838800);
    expect((await order('PRO')).amount).toBe(79900);
    const refuse = (body: object) =>
      http()
        .post(`/api/v1/workspaces/${ws}/billing/orders`)
        .set(auth())
        .send(body)
        .expect(400);
    await refuse({ plan: 'FREE' });
    // Growth is no longer sold; Team needs 3 to 50 whole seats.
    await refuse({ plan: 'GROWTH' });
    await refuse({ plan: 'TEAM' });
    await refuse({ plan: 'TEAM', seats: 2 });
    await refuse({ plan: 'TEAM', seats: 51 });
    await refuse({ plan: 'TEAM', seats: 3.5 });
    await refuse({ plan: 'TEAM', seats: 3, amount: 100 });
  });

  it('refuses fewer seats than the workspace has developers', async () => {
    const invites = [1, 2, 3].map((i) => ({
      workspaceId: ws,
      email: `seat-${i}-${email}`,
      role: 'MEMBER' as const,
      tokenHash: `seat-${i}-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    }));
    await prisma.workspaceInvitation.createMany({ data: invites });
    try {
      const res = await http()
        .post(`/api/v1/workspaces/${ws}/billing/orders`)
        .set(auth())
        .send({ plan: 'TEAM', seats: 3 })
        .expect(400);
      expect((res.body as { message: string }).message).toContain(
        'Pay for at least 4 seats',
      );
      await http()
        .post(`/api/v1/workspaces/${ws}/billing/orders`)
        .set(auth())
        .send({ plan: 'PRO' })
        .expect(400);
      expect((await order('TEAM', 4)).amount).toBe(279600);
    } finally {
      await prisma.workspaceInvitation.deleteMany({
        where: { workspaceId: ws },
      });
    }
  });

  it('refuses a wrong signature or missing fields, and does not apply the plan', async () => {
    const o = await order('TEAM');
    await http()
      .post(`/api/v1/workspaces/${ws}/billing/verify`)
      .set(auth())
      .send({
        razorpay_order_id: o.orderId,
        razorpay_payment_id: 'pay_Fake1',
        razorpay_signature: sign(o.orderId, 'pay_Other'),
      })
      .expect(400);
    await http()
      .post(`/api/v1/workspaces/${ws}/billing/verify`)
      .set(auth())
      .send({ razorpay_order_id: o.orderId })
      .expect(400);
    const row = await prisma.payment.findUniqueOrThrow({
      where: { orderId: o.orderId },
    });
    expect(row.status).toBe('CREATED');
    const w = await prisma.workspace.findUniqueOrThrow({ where: { id: ws } });
    expect(w.plan).toBe('FREE');
  });

  it('a valid signature applies the plan for 30 days, once', async () => {
    const o = await order('TEAM', 7);
    const body = {
      razorpay_order_id: o.orderId,
      razorpay_payment_id: 'pay_Good1',
      razorpay_signature: sign(o.orderId, 'pay_Good1'),
    };
    const res = await http()
      .post(`/api/v1/workspaces/${ws}/billing/verify`)
      .set(auth())
      .send(body)
      .expect(200);
    const plan = res.body as {
      plan: string;
      seats: number | null;
      trial: boolean;
      paidUntil: string;
      limits: { developers: number };
    };
    expect(plan).toMatchObject({
      plan: 'TEAM',
      seats: 7,
      trial: false,
      limits: { developers: 7 },
    });
    const days = (Date.parse(plan.paidUntil) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    // Replaying the same payment doesn't add another month.
    const again = await http()
      .post(`/api/v1/workspaces/${ws}/billing/verify`)
      .set(auth())
      .send(body)
      .expect(200);
    expect((again.body as { paidUntil: string }).paidUntil).toBe(
      plan.paidUntil,
    );
  });

  it('the webhook applies a captured payment even if the browser never verified', async () => {
    await prisma.workspace.update({
      where: { id: ws },
      data: { plan: 'FREE', paidUntil: null, seats: null },
    });
    const o = await order('PRO');
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: 'pay_Hook1', order_id: o.orderId } },
      },
    });
    const sig = createHmac('sha256', 'e2e_webhook_secret')
      .update(payload)
      .digest('hex');
    const post = (signature: string) =>
      http()
        .post('/api/v1/billing/razorpay/webhook')
        .set({
          'Content-Type': 'application/json',
          'X-Razorpay-Signature': signature,
        })
        .send(payload);

    await post('0'.repeat(64)).expect(401);
    expect(
      (
        await prisma.payment.findUniqueOrThrow({
          where: { orderId: o.orderId },
        })
      ).status,
    ).toBe('CREATED');

    expect((await post(sig).expect(200)).body).toEqual({ result: 'applied' });
    const w = await prisma.workspace.findUniqueOrThrow({ where: { id: ws } });
    expect(w.plan).toBe('PRO');
    const until = w.paidUntil?.getTime() ?? 0;

    // Razorpay retries, and the browser verify can arrive after: applied once.
    await post(sig).expect(200);
    await http()
      .post(`/api/v1/workspaces/${ws}/billing/verify`)
      .set(auth())
      .send({
        razorpay_order_id: o.orderId,
        razorpay_payment_id: 'pay_Hook1',
        razorpay_signature: sign(o.orderId, 'pay_Hook1'),
      })
      .expect(200);
    const again = await prisma.workspace.findUniqueOrThrow({
      where: { id: ws },
    });
    expect(again.paidUntil?.getTime()).toBe(until);
  });

  it('the webhook ignores other events and unknown orders', async () => {
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_X', order_id: 'order_Nope' } } },
    });
    const sig = createHmac('sha256', 'e2e_webhook_secret')
      .update(payload)
      .digest('hex');
    const res = await http()
      .post('/api/v1/billing/razorpay/webhook')
      .set({ 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig })
      .send(payload)
      .expect(200);
    expect(res.body).toEqual({ result: 'ignored' });
  });

  it('a Razorpay auth failure is a 503, not a 401 that would sign the user out', async () => {
    jest
      .spyOn(razorpay, 'createOrder')
      .mockRejectedValueOnce(new RazorpayError(401, 'Authentication failed'));
    await http()
      .post(`/api/v1/workspaces/${ws}/billing/orders`)
      .set(auth())
      .send({ plan: 'TEAM', seats: 3 })
      .expect(503);
  });
});
