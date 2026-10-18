-- Plans: FREE / TEAM / GROWTH, a 14-day TEAM trial for new workspaces,
-- and a monthly usage counter for briefs (plan_change calls).
CREATE TYPE "plan" AS ENUM ('FREE', 'TEAM', 'GROWTH');

ALTER TABLE "workspaces"
  ADD COLUMN "plan" "plan" NOT NULL DEFAULT 'FREE',
  ADD COLUMN "trial_ends_at" TIMESTAMP(3) DEFAULT (now() + '14 days'::interval);

-- Workspaces that exist today are early users / design partners: 3 months of TEAM.
UPDATE "workspaces" SET "trial_ends_at" = now() + '90 days'::interval;

CREATE TABLE "workspace_usage" (
    "workspace_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "briefs" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_usage_pkey" PRIMARY KEY ("workspace_id","month")
);

ALTER TABLE "workspace_usage" ADD CONSTRAINT "workspace_usage_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
