-- One-time sign-up codes: a 6-digit code emailed to new password accounts.
ALTER TABLE "users" ADD COLUMN "email_code_hash" TEXT;
ALTER TABLE "users" ADD COLUMN "email_code_expires_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "email_code_attempts" INTEGER NOT NULL DEFAULT 0;

-- Accounts made before codes existed keep working (they include the
-- directory review account): only new password sign-ups must verify.
UPDATE "users" SET "email_verified_at" = "created_at" WHERE "email_verified_at" IS NULL;
