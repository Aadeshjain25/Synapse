-- When the "trial ends soon" email was sent (once per workspace).
ALTER TABLE "workspaces" ADD COLUMN "trial_reminder_sent_at" TIMESTAMP(3);
