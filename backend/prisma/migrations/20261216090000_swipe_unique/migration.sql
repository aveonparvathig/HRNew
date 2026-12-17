-- Remove exact repeats (same person, minute and direction) so the unique index
-- can be added. Keeps one of each: a noted one first, then the oldest.
DELETE FROM "swipes" WHERE "id" IN (
    SELECT "id" FROM (
        SELECT "id", ROW_NUMBER() OVER (
            PARTITION BY "organizationId", "personId", "date", "time", "direction"
            ORDER BY ("note" = ''), "createdAt", "id"
        ) AS rn
        FROM "swipes"
    ) ranked
    WHERE rn > 1
);

-- CreateIndex
CREATE UNIQUE INDEX "swipes_organizationId_personId_date_time_direction_key" ON "swipes"("organizationId", "personId", "date", "time", "direction");
