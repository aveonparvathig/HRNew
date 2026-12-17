-- CreateTable
CREATE TABLE "attendance_devices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "directionMode" TEXT NOT NULL DEFAULT 'AUTO',
    "pushKey" TEXT NOT NULL,
    "requireKey" BOOLEAN NOT NULL DEFAULT true,
    "allowedIps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "utcOffsetMinutes" INTEGER NOT NULL DEFAULT 330,
    "setClock" BOOLEAN NOT NULL DEFAULT true,
    "startDate" TEXT NOT NULL DEFAULT '',
    "attlogStamp" TEXT NOT NULL DEFAULT '0',
    "lastSeenAt" TIMESTAMP(3),
    "lastSeenIp" TEXT NOT NULL DEFAULT '',
    "lastPunch" TEXT NOT NULL DEFAULT '',
    "lastRefusedAt" TIMESTAMP(3),
    "lastRefusedReason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "held_punches" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "time" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "held_punches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_devices_serialNumber_key" ON "attendance_devices"("serialNumber");

-- CreateIndex
CREATE INDEX "attendance_devices_organizationId_idx" ON "attendance_devices"("organizationId");

-- CreateIndex
CREATE INDEX "held_punches_organizationId_userId_idx" ON "held_punches"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "held_punches_deviceId_userId_date_time_direction_key" ON "held_punches"("deviceId", "userId", "date", "time", "direction");

-- AddForeignKey
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "held_punches" ADD CONSTRAINT "held_punches_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "attendance_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

