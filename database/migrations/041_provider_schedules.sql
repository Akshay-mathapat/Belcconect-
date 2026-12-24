-- Migration 041: Server-backed provider working schedules, breaks, unavailable dates, and special hours.
-- Backward-compatible: NULL weekly_schedule preserves default availability for existing providers.

ALTER TABLE public.service_providers
  ADD COLUMN IF NOT EXISTS weekly_schedule JSONB,
  ADD COLUMN IF NOT EXISTS unavailable_dates TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS special_hours JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS schedule_updated_at TIMESTAMPTZ;
