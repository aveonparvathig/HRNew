-- Adds "weekOffRules" on databases built from empty, where
-- 20261007081355_leave_weekoff_rules ran before these tables were created.
-- Changes nothing where the columns already exist.

-- AlterTable
ALTER TABLE "attendance_profiles" ADD COLUMN IF NOT EXISTS "weekOffRules" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "leave_settings" ADD COLUMN IF NOT EXISTS "weekOffRules" JSONB NOT NULL DEFAULT '[]';
