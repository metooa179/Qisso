-- Reading time: the analytics board (§36) needs real seconds, not an estimate.
ALTER TABLE "ReadingHistory" ADD COLUMN "seconds" INTEGER NOT NULL DEFAULT 0;
