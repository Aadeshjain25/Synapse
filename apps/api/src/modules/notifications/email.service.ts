import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { NotifyConfig } from '../../config/notify.config';
import type { Email } from './templates';

/** Sends email through Resend's HTTP API. Off (and silent) without a key. */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly config: NotifyConfig;
  private warned = false;

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<NotifyConfig>('notify');
  }

  get enabled(): boolean {
    return !!this.config.resendApiKey;
  }

  /** Never throws: a failed email must not fail the request that caused it. */
  async send(to: string | string[], email: Email): Promise<boolean> {
    const recipients = (Array.isArray(to) ? to : [to]).filter(Boolean);
    if (!recipients.length) return false;
    if (!this.enabled) {
      if (!this.warned) {
        this.logger.log('Emails are off (RESEND_API_KEY not set).');
        this.warned = true;
      }
      return false;
    }
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.emailFrom,
          to: recipients,
          reply_to: this.config.supportEmail,
          subject: email.subject,
          html: email.html,
          text: email.text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        this.logger.warn(
          `Email "${email.subject}" failed: ${res.status} ${await res.text().catch(() => '')}`,
        );
        return false;
      }
      return true;
    } catch (error) {
      this.logger.warn(
        `Email "${email.subject}" failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
