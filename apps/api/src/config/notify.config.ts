import { cleanSecret } from './razorpay.config';

export interface NotifyConfig {
  /** Resend API key. Empty: emails are skipped (logged once). */
  resendApiKey: string;
  /** Sender, e.g. "Synapse <hello@asksynapse.in>" (domain verified in Resend). */
  emailFrom: string;
  /** Where replies and support questions go. */
  supportEmail: string;
  /** Emails allowed to open /admin (comma-separated in ADMIN_EMAILS). */
  adminEmails: string[];
}

export default (): { notify: NotifyConfig } => ({
  notify: {
    resendApiKey: cleanSecret(process.env.RESEND_API_KEY),
    emailFrom:
      cleanSecret(process.env.EMAIL_FROM) || 'Synapse <hello@asksynapse.in>',
    supportEmail:
      cleanSecret(process.env.SUPPORT_EMAIL) || 'support@asksynapse.in',
    adminEmails: (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  },
});
