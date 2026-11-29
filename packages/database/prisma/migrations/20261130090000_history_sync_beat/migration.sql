-- Heartbeat of a running history sync: a lock that a sync whose server died
-- (a deploy) stops refreshing, so another process can take the sync over.
ALTER TABLE "public"."repositories" ADD COLUMN "history_sync_beat_at" TIMESTAMP(3);
