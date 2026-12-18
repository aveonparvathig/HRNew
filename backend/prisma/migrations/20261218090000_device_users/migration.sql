-- AlterTable
ALTER TABLE "attendance_devices" ADD COLUMN     "nextCommandSeq" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "syncUsers" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "traceUntil" TIMESTAMP(3),
ADD COLUMN     "userStamp" TEXT NOT NULL DEFAULT '0',
ADD COLUMN     "usersReadAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "device_users" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "pin" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "privilege" INTEGER NOT NULL DEFAULT 0,
    "card" TEXT NOT NULL DEFAULT '',
    "hasPassword" BOOLEAN NOT NULL DEFAULT false,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_commands" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "pin" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL DEFAULT '',
    "line" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "returnCode" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "device_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_traces" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "way" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_traces_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "device_users_organizationId_idx" ON "device_users"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "device_users_deviceId_pin_key" ON "device_users"("deviceId", "pin");

-- CreateIndex
CREATE INDEX "device_commands_deviceId_status_idx" ON "device_commands"("deviceId", "status");

-- CreateIndex
CREATE INDEX "device_commands_organizationId_createdAt_idx" ON "device_commands"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "device_commands_deviceId_seq_key" ON "device_commands"("deviceId", "seq");

-- CreateIndex
CREATE INDEX "device_traces_deviceId_createdAt_idx" ON "device_traces"("deviceId", "createdAt");

-- AddForeignKey
ALTER TABLE "device_users" ADD CONSTRAINT "device_users_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "attendance_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "attendance_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_traces" ADD CONSTRAINT "device_traces_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "attendance_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
