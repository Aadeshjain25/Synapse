import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';

import { Public } from '../auth/decorators/public.decorator';
import { BillingService } from './billing.service';

/** Razorpay → Synapse. Configure in Razorpay: Settings → Webhooks. */
@ApiTags('billing')
@Controller('billing')
export class BillingWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @SkipThrottle()
  @Post('razorpay/webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Razorpay webhook (payment.captured / order.paid), HMAC verified',
  })
  @ApiOkResponse({ description: '{ result: "applied" | "ignored" }' })
  @ApiUnauthorizedResponse({ description: 'Invalid X-Razorpay-Signature.' })
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
  ): Promise<{ result: 'applied' | 'ignored' }> {
    const result = await this.billing.webhook(
      req.rawBody,
      signature,
      (req.body ?? {}) as Record<string, unknown>,
    );
    return { result };
  }
}
