-- Migration 043: Rate limit hardening (additive cooldown_until + updated_at for exponential backoff)
-- Safe and backward-compatible for existing databases.

ALTER TABLE public.rate_limits
  ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_rate_limits_cooldown_until
  ON public.rate_limits (cooldown_until)
  WHERE cooldown_until IS NOT NULL;
