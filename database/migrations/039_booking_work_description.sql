-- Migration 039: Add customer work description to bookings
-- Idempotent migration: safe to re-run.
--
-- ROLLBACK NOTE:
--   ALTER TABLE bookings DROP COLUMN IF EXISTS work_description;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS work_description TEXT;
