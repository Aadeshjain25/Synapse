import { Global, Module } from '@nestjs/common';

import { EmailService } from './email.service';
import { NotificationsService } from './notifications.service';

/** Global: signup, scans, plans and billing all send emails through it. */
@Global()
@Module({
  providers: [EmailService, NotificationsService],
  exports: [NotificationsService, EmailService],
})
export class NotificationsModule {}
