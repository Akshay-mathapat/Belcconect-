-- Migration 002: Create base calls table before 014_call_termination_reasons.sql alters it.
-- Safe and idempotent for existing databases.

CREATE TABLE IF NOT EXISTS public.calls (
    id CHARACTER VARYING NOT NULL,
    caller_id CHARACTER VARYING NOT NULL,
    receiver_id CHARACTER VARYING NOT NULL,
    booking_id CHARACTER VARYING,
    status CHARACTER VARYING NOT NULL,
    started_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    answered_at TIMESTAMP WITHOUT TIME ZONE,
    ended_at TIMESTAMP WITHOUT TIME ZONE,
    duration_seconds INTEGER DEFAULT 0,
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_calls_caller_id ON public.calls(caller_id);
CREATE INDEX IF NOT EXISTS idx_calls_receiver_id ON public.calls(receiver_id);
CREATE INDEX IF NOT EXISTS idx_calls_status ON public.calls(status);
