-- AlterTable
ALTER TABLE "public"."repositories" ADD COLUMN     "history_sync_error" TEXT,
ADD COLUMN     "history_synced_at" TIMESTAMP(3);
