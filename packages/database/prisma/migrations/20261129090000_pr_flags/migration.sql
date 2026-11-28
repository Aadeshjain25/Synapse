-- PR bot flags kept across pushes, with what happened next (acted-on tracking).
-- CreateEnum
CREATE TYPE "PrFlagOutcome" AS ENUM ('OPEN', 'ACTED', 'IGNORED');

-- CreateTable
CREATE TABLE "pr_flags" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "line" INTEGER,
    "raised_sha" VARCHAR(40) NOT NULL,
    "raised_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" "PrFlagOutcome" NOT NULL DEFAULT 'OPEN',
    "reason" TEXT,
    "resolved_sha" VARCHAR(40),
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "pr_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pr_flags_raised_at_kind_idx" ON "pr_flags"("raised_at", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "pr_flags_repository_id_number_key_key" ON "pr_flags"("repository_id", "number", "key");

-- AddForeignKey
ALTER TABLE "pr_flags" ADD CONSTRAINT "pr_flags_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

