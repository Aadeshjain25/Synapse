import { Module } from '@nestjs/common';

import { WorkspacesModule } from '../workspaces/workspaces.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { RazorpayApi } from './razorpay.api';

@Module({
  imports: [WorkspacesModule],
  controllers: [BillingController],
  providers: [BillingService, RazorpayApi],
})
export class BillingModule {}
