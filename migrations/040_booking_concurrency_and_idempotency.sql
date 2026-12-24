-- Migration 040: Booking concurrency, active-slot uniqueness, and idempotency protection.
-- Backward-compatible and safe for existing databases.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS idempotency_key CHARACTER VARYING(128);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_idempotency_key
  ON public.bookings (customer_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Prevent simultaneous double bookings on the same provider + date + time slot
-- while allowing rebooking after cancellation, rejection, expiry, no-show, or completion.
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_active_slot_unique
  ON public.bookings (provider_id, date, LOWER(TRIM(time)))
  WHERE status IS NULL
     OR LOWER(status) NOT IN (
       'cancelled',
       'rejected',
       'declined',
       'expired',
       'providernoshow',
       'customernoshow',
       'completed'
     );
