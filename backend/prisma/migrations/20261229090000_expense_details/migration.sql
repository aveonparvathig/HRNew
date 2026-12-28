-- Expense lines: who pays, bill and GST details, client and mileage.
ALTER TABLE "expense_lines"
  ADD COLUMN "reimbursable" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "billNumber" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "gstin" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "gstAmount" DOUBLE PRECISION,
  ADD COLUMN "clientId" TEXT,
  ADD COLUMN "distanceKm" DOUBLE PRECISION,
  ADD COLUMN "vehicle" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "ratePerKm" DOUBLE PRECISION;

CREATE INDEX "expense_lines_clientId_idx" ON "expense_lines"("clientId");

ALTER TABLE "expense_lines" ADD CONSTRAINT "expense_lines_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "income_clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Mileage rates and the rules an approver is warned about.
CREATE TABLE "expense_settings" (
  "organizationId" TEXT NOT NULL,
  "carRatePerKm" DOUBLE PRECISION,
  "bikeRatePerKm" DOUBLE PRECISION,
  "receiptAbove" DOUBLE PRECISION,
  "categoryLimits" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "expense_settings_pkey" PRIMARY KEY ("organizationId")
);
