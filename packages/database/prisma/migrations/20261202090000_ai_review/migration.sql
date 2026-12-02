-- AI PR review (review engine): monthly usage, and inline-comment tracking
-- on pr_flags (kind 'ai_review'): text, GitHub ids, 👍/👎 counts.
ALTER TABLE "workspace_usage" ADD COLUMN "ai_reviews" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "pr_flags" ADD COLUMN "message" TEXT,
ADD COLUMN "comment_id" TEXT,
ADD COLUMN "thread_id" TEXT,
ADD COLUMN "thumbs_up" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "thumbs_down" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "pr_flags_repository_id_kind_idx" ON "pr_flags"("repository_id", "kind");
