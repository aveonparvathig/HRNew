-- Minutes after a shift's start before an arrival counts as late.
ALTER TABLE "shifts" ADD COLUMN "graceMinutes" INTEGER NOT NULL DEFAULT 10;
