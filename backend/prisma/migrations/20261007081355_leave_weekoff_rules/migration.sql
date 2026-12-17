-- This migration is dated before the ones that create these two tables
-- (20261017090000_leave_core and 20261020090000_attendance_foundation), so on
-- an empty database the tables do not exist yet. The guards make it a no-op
-- there; 20261216100000_weekoff_rules_ensure then adds the columns.
-- Databases that already applied this migration do not run it again.

-- AlterTable
ALTER TABLE IF EXISTS "attendance_profiles" ADD COLUMN IF NOT EXISTS "weekOffRules" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE IF EXISTS "leave_settings" ADD COLUMN IF NOT EXISTS "weekOffRules" JSONB NOT NULL DEFAULT '[]';
