import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { RazorpayConfig } from '../../config/razorpay.config';

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

/** Razorpay rejected the request (bad input, or our keys). */
export class RazorpayError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const API = 'https://api.razorpay.com/v1';

/** The one Razorpay call we need, over plain fetch (Basic auth with the key pair). */
@Injectable()
export class RazorpayApi {
  private readonly logger = new Logger(RazorpayApi.name);
  private readonly config: RazorpayConfig;

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<RazorpayConfig>('razorpay');
    // Safe to log: the key id is public; only the secret's length is shown.
    const { keyId, keySecret, webhookSecret } = this.config;
    if (!this.config.enabled) {
      this.logger.log('Razorpay: off (RAZORPAY_KEY_ID or _SECRET not set)');
    } else {
      const mode = keyId.startsWith('rzp_live_') ? 'LIVE' : 'TEST';
      this.logger.log(
        `Razorpay: ${mode} mode, key ${keyId}, secret ${keySecret.length} chars, ` +
          `webhook secret ${webhookSecret ? 'set' : 'NOT set'}`,
      );
    }
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  get keyId(): string {
    return this.config.keyId;
  }

  get keySecret(): string {
    return this.config.keySecret;
  }

  get webhookSecret(): string {
    return this.config.webhookSecret;
  }

  assertEnabled(): void {
    if (!this.config.enabled) {
      throw new ServiceUnavailableException(
        'Online payment is not set up yet. Email us to upgrade.',
      );
    }
  }

  async createOrder(input: {
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<RazorpayOrder> {
    this.assertEnabled();
    const auth = Buffer.from(
      `${this.config.keyId}:${this.config.keySecret}`,
    ).toString('base64');
    const res = await fetch(`${API}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: { description?: string };
    } & Partial<RazorpayOrder>;
    if (!res.ok) {
      const message = body.error?.description ?? `HTTP ${res.status}`;
      this.logger.warn(`Razorpay order failed: ${res.status} ${message}`);
      throw new RazorpayError(res.status, message);
    }
    return body as RazorpayOrder;
  }
}
