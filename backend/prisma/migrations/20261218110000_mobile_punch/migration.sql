-- Where a work location is, so employees there can punch from a phone nearby.
ALTER TABLE "work_locations" ADD COLUMN "latitude" DOUBLE PRECISION,
ADD COLUMN "longitude" DOUBLE PRECISION,
ADD COLUMN "punchRadiusMeters" INTEGER NOT NULL DEFAULT 200;

-- CreateTable
CREATE TABLE "punch_proofs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "swipeId" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyMeters" DOUBLE PRECISION NOT NULL,
    "distanceMeters" INTEGER NOT NULL,
    "locationName" TEXT NOT NULL DEFAULT '',
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "storage" TEXT NOT NULL DEFAULT 'DB',
    "storageKey" TEXT NOT NULL DEFAULT '',
    "fileData" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "punch_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "punch_proofs_swipeId_key" ON "punch_proofs"("swipeId");

-- CreateIndex
CREATE INDEX "punch_proofs_organizationId_idx" ON "punch_proofs"("organizationId");

-- AddForeignKey
ALTER TABLE "punch_proofs" ADD CONSTRAINT "punch_proofs_swipeId_fkey" FOREIGN KEY ("swipeId") REFERENCES "swipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
