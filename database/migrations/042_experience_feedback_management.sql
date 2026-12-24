-- Migration 042: First-Party User Experience & Feedback Management System
-- Extends app_feedback backward-compatibly and adds usability_test_sessions.

ALTER TABLE public.app_feedback
  ADD COLUMN IF NOT EXISTS module VARCHAR(60) NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS issue_type VARCHAR(40) NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS ease_of_use_rating INTEGER CHECK (ease_of_use_rating IS NULL OR (ease_of_use_rating >= 1 AND ease_of_use_rating <= 5)),
  ADD COLUMN IF NOT EXISTS navigation_rating INTEGER CHECK (navigation_rating IS NULL OR (navigation_rating >= 1 AND navigation_rating <= 5)),
  ADD COLUMN IF NOT EXISTS performance_rating INTEGER CHECK (performance_rating IS NULL OR (performance_rating >= 1 AND performance_rating <= 5)),
  ADD COLUMN IF NOT EXISTS module_rating INTEGER CHECK (module_rating IS NULL OR (module_rating >= 1 AND module_rating <= 5)),
  ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS internal_notes TEXT,
  ADD COLUMN IF NOT EXISTS user_response TEXT,
  ADD COLUMN IF NOT EXISTS resolution_notes TEXT,
  ADD COLUMN IF NOT EXISTS assigned_to VARCHAR(120),
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS submission_fingerprint VARCHAR(128);

CREATE INDEX IF NOT EXISTS idx_app_feedback_user_created ON public.app_feedback (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_feedback_status_priority ON public.app_feedback (status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_feedback_fingerprint ON public.app_feedback (user_id, submission_fingerprint, created_at DESC);

CREATE TABLE IF NOT EXISTS public.usability_test_sessions (
  id VARCHAR(100) PRIMARY KEY,
  tester_id VARCHAR(100) NOT NULL,
  tester_role VARCHAR(50) NOT NULL,
  assigned_task VARCHAR(255) NOT NULL,
  completed BOOLEAN NOT NULL,
  time_taken_seconds INTEGER CHECK (time_taken_seconds IS NULL OR time_taken_seconds >= 0),
  assistance_required BOOLEAN NOT NULL DEFAULT FALSE,
  difficulties TEXT,
  satisfaction_rating INTEGER CHECK (satisfaction_rating IS NULL OR (satisfaction_rating >= 1 AND satisfaction_rating <= 5)),
  suggestions TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_usability_test_sessions_created ON public.usability_test_sessions (created_at DESC);
