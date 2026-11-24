-- Creator referral links (?ref=…): which creator a user signed up through.
ALTER TABLE "users" ADD COLUMN "referred_by" TEXT;
ALTER TABLE "users" ADD COLUMN "referred_at" TIMESTAMP(3);

CREATE INDEX "users_referred_by_idx" ON "users"("referred_by");
