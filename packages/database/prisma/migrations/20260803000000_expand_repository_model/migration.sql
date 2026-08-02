CREATE TYPE "public"."RepositoryProvider" AS ENUM ('GITHUB');

ALTER TABLE "public"."Repository"
ADD COLUMN     "description" TEXT,
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "fullName" TEXT,
ADD COLUMN     "installationId" TEXT,
ADD COLUMN     "isArchived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isPrivate" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastScannedAt" TIMESTAMP(3),
ALTER COLUMN   "provider" TYPE "public"."RepositoryProvider"
USING ("provider"::text::"public"."RepositoryProvider");

UPDATE "public"."Repository"
SET "fullName" = "owner" || '/' || "name"
WHERE "fullName" IS NULL;

ALTER TABLE "public"."Repository"
ALTER COLUMN "fullName" SET NOT NULL;

CREATE UNIQUE INDEX "Repository_fullName_key" ON "public"."Repository"("fullName");
CREATE UNIQUE INDEX "Repository_externalId_key" ON "public"."Repository"("externalId");
CREATE INDEX "Repository_provider_owner_name_idx" ON "public"."Repository"("provider", "owner", "name");
CREATE INDEX "Repository_status_idx" ON "public"."Repository"("status");
