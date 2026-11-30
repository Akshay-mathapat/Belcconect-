-- Migration 038: Area-wise Provider Discovery for BelConnect
-- Idempotent migration: safe to re-run.
--
-- ROLLBACK NOTE:
--   To roll back this migration manually:
--     DROP TABLE IF EXISTS area_zero_result_counts;
--     DROP TABLE IF EXISTS provider_service_areas;
--     ALTER TABLE service_providers DROP COLUMN IF EXISTS serves_all_areas;
--     DROP TABLE IF EXISTS service_areas;

-- 1. Service areas lookup table (localized names for hi/kn/mr marked: needs native review)
CREATE TABLE IF NOT EXISTS service_areas (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_hi TEXT NOT NULL, -- needs native review
  name_kn TEXT NOT NULL, -- needs native review
  name_mr TEXT NOT NULL, -- needs native review
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_service_areas_active_sort
  ON service_areas (sort_order, id)
  WHERE is_active = TRUE;

-- Seed the 6 Belagavi areas (hi/kn/mr translations: needs native review)
INSERT INTO service_areas (slug, name_en, name_hi, name_kn, name_mr, sort_order, is_active)
VALUES
  ('tilakwadi', 'Tilakwadi', 'तिलकवाड़ी', 'ತಿಲಕವಾಡಿ', 'टिळकवाडी', 1, TRUE),
  ('shahapur', 'Shahapur', 'शाहपुर', 'ಶಹಾಪುರ', 'शहापूर', 2, TRUE),
  ('camp', 'Camp', 'कैंप', 'ಕ್ಯಾಂಪ್', 'कॅम्प', 3, TRUE),
  ('vadgaon', 'Vadgaon', 'वडगांव', 'ವಡಗಾಂವ್', 'वडगाव', 4, TRUE),
  ('angol', 'Angol', 'अंगोल', 'ಅಂಗೋಲ್', 'अंगोळ', 5, TRUE),
  ('mahantesh-nagar', 'Mahantesh Nagar', 'महांतेश नगर', 'ಮಹಾಂತೇಶ ನಗರ', 'महांतेश नगर', 6, TRUE)
ON CONFLICT (slug) DO NOTHING;

-- 2. Provider <-> Area mapping table
CREATE TABLE IF NOT EXISTS provider_service_areas (
  provider_id VARCHAR NOT NULL REFERENCES service_providers(id) ON DELETE CASCADE,
  area_id INTEGER NOT NULL REFERENCES service_areas(id) ON DELETE CASCADE,
  PRIMARY KEY (provider_id, area_id)
);

CREATE INDEX IF NOT EXISTS idx_provider_service_areas_area_id
  ON provider_service_areas (area_id, provider_id);

-- 3. City-wide flag on service_providers (defaults TRUE so existing providers remain visible everywhere)
ALTER TABLE service_providers
  ADD COLUMN IF NOT EXISTS serves_all_areas BOOLEAN NOT NULL DEFAULT TRUE;

-- Indexes to support area-filtered service discovery at scale
CREATE INDEX IF NOT EXISTS idx_service_providers_verified_avail
  ON service_providers (id)
  WHERE is_available = TRUE AND verification_status = 'verified';

CREATE INDEX IF NOT EXISTS idx_service_providers_verified_avail_all_areas
  ON service_providers (id)
  WHERE is_available = TRUE AND verification_status = 'verified' AND serves_all_areas = TRUE;

CREATE INDEX IF NOT EXISTS idx_services_provider_avail_created
  ON services (provider_id, created_at DESC, id DESC)
  WHERE is_available = TRUE;

-- 4. Anonymous daily aggregate counter for zero-result searches (no user_id, no free-text)
CREATE TABLE IF NOT EXISTS area_zero_result_counts (
  search_date DATE NOT NULL DEFAULT CURRENT_DATE,
  area_slug TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  hit_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (search_date, area_slug, category)
);
