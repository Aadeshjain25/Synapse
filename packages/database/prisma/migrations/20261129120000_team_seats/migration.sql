-- Team is priced per developer: the seats a workspace paid for (and the
-- seats of a cheaper plan queued after it), and the seats each order bought.
ALTER TABLE "public"."workspaces" ADD COLUMN "seats" INTEGER,
ADD COLUMN "next_seats" INTEGER;

ALTER TABLE "public"."payments" ADD COLUMN "seats" INTEGER;
