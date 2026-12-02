-- AlterTable: student placement details on the person registry
ALTER TABLE "Person" ADD COLUMN "technologies" TEXT NOT NULL DEFAULT '',
ADD COLUMN "placementCoordinator" TEXT NOT NULL DEFAULT '',
ADD COLUMN "placementCoordinatorNo" TEXT NOT NULL DEFAULT '',
ADD COLUMN "hodName" TEXT NOT NULL DEFAULT '',
ADD COLUMN "collegePhone" TEXT NOT NULL DEFAULT '',
ADD COLUMN "collegeEmail" TEXT NOT NULL DEFAULT '',
ADD COLUMN "tempAddress" TEXT NOT NULL DEFAULT '';

-- AlterTable: board / university on qualifications
ALTER TABLE "education" ADD COLUMN "board" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "internships" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "domain" TEXT NOT NULL DEFAULT '',
    "technology" TEXT NOT NULL DEFAULT '',
    "fromDate" TEXT,
    "toDate" TEXT,
    "duration" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "internships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "internships_organizationId_personId_idx" ON "internships"("organizationId", "personId");

-- AddForeignKey
ALTER TABLE "internships" ADD CONSTRAINT "internships_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
