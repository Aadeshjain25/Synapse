-- What happens on the public repo pages (asksynapse.in/github), for the
-- admin numbers: page opens, questions and their answers, 👍/👎. Anonymous:
-- a random per-browser id, never an IP address or an account.
CREATE TABLE "public_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "kind" TEXT NOT NULL,
  "repo" TEXT NOT NULL,
  "question" TEXT,
  "ai_status" TEXT,
  "top_file" TEXT,
  "visitor" TEXT,
  "referrer" TEXT,
  "vote" SMALLINT,
  CONSTRAINT "public_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "public_events_created_at_idx" ON "public_events"("created_at");
CREATE INDEX "public_events_kind_created_at_idx" ON "public_events"("kind", "created_at");
