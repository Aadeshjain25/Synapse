-- AI-checked answers counted per workspace and month, like briefs.
ALTER TABLE "workspace_usage" ADD COLUMN "ai_checks" INTEGER NOT NULL DEFAULT 0;

-- A cheaper plan paid for while a dearer one is still running starts when
-- the current paid period ends.
ALTER TABLE "workspaces" ADD COLUMN "next_plan" "plan";
ALTER TABLE "workspaces" ADD COLUMN "next_paid_until" TIMESTAMP(3);
