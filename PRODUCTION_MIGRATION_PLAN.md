# BelConnect — Production Migration & Deployment Plan (Migrations 040–042)

## 1. Verified Production Database State (Read-Only Inspection)

Inspected production PostgreSQL (`schema_migrations`, `information_schema.columns`, `public.bookings`) strictly read-only:

- **Latest applied migration**: `039_booking_work_description.sql` (`2026-12-17T07:15:17.318Z`)
- **Held migration**: `031_drop_legacy_kyc_columns.sql` (explicitly excluded by `EXCLUDED_FROM_AUTO_RUN` in `scripts/run-migrations.js`)
- **Missing migrations**:
  1. `040_booking_concurrency_and_idempotency.sql` (`bookings.idempotency_key`, `idx_bookings_idempotency_key`, `idx_bookings_active_slot_unique`)
  2. `041_provider_schedules.sql` (`service_providers.weekly_schedule`, `unavailable_dates`, `special_hours`, `schedule_updated_at`)
  3. `042_experience_feedback_management.sql` (`app_feedback` columns + `usability_test_sessions` table)
- **Duplicate active booking check**: `0` duplicate `(provider_id, date, LOWER(TRIM(time)))` active slots found in `public.bookings` — `040` unique index creation will not conflict with existing bookings.

---

## 2. Lock & Compatibility Review

- **040 (`bookings`)**: `ADD COLUMN IF NOT EXISTS idempotency_key` (metadata-only brief `ACCESS EXCLUSIVE` lock); `CREATE UNIQUE INDEX` takes a `SHARE` lock on `bookings` during build (brief on small/medium tables; run during low traffic). Fully compatible with both the current and updated `/api/bookings` route.
- **041 (`service_providers`)**: `ADD COLUMN IF NOT EXISTS` with `DEFAULT '{}'` / `DEFAULT '{}'::jsonb` (instant metadata-only operation in PostgreSQL 11+, no table rewrite).
- **042 (`app_feedback`, `usability_test_sessions`)**: `ADD COLUMN IF NOT EXISTS` + `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`. Backward-compatible with existing feedback rows.

---

## 3. Step 1 — Mandatory Pre-Migration Backup (PowerShell)

Run this **before** applying any migration to production (using `DATABASE_URL` from `.env` or Render Dashboard, never committed):

```powershell
cd C:\BELCONNECT\belconnectt
New-Item -ItemType Directory -Force -Path .\backups | Out-Null

# Load .env into current session only (do not echo DATABASE_URL)
Get-Content .\.env | ForEach-Object {
  if ($_ -match '^([A-Za-z0-9_]+)=(.*)$') {
    [System.Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
  }
}

$ts = Get-Date -Format "yyyyMMdd-HHmmss"
$backupFile = ".\backups\belconnect_prod_pre_040_042_$ts.dump"
pg_dump "$env:DATABASE_URL" --format=custom --no-owner --no-acl --file="$backupFile"
if ($LASTEXITCODE -ne 0) { throw "pg_dump backup failed; aborting migration." }
Get-Item $backupFile | Select-Object FullName, Length
```

*(Note: `backups/` should not be committed to Git.)*

---

## 4. Step 2 — Controlled Migration Execution (Preserving Safety Guards)

1. Verify migration status and dry-run order first:
   ```powershell
   cd C:\BELCONNECT\belconnectt
   node scripts/run-migrations.js --status
   node scripts/run-migrations.js --dry-run
   ```
2. Apply only when ready (explicitly passing `--allow-production` as required by `scripts/run-migrations.js`, keeping `031` excluded):
   ```powershell
   node scripts/run-migrations.js --allow-production
   ```
3. Re-verify `040`, `041`, and `042` are recorded and `031` remains unapplied:
   ```powershell
   node scripts/run-migrations.js --status
   ```

---

## 5. Step 3 — Deployment Order

1. **Take `pg_dump` backup** (Step 1).
2. **Run migrations `040`–`042`** on production Render PostgreSQL (Step 2).
3. **Push `main` to GitHub** and deploy Vercel frontend (with `SAVEPOINT` fix in `bookings/route.ts`, `common.cancel` translation, and Phase 6 updates).
4. **Smoke-test production** by creating and cancelling a test booking or checking `/api/services` and `/feedback`.

---

## 6. Rollback Plan

If an unexpected issue occurs after migration:

- **Option A — Schema-only rollback (preserves existing bookings/providers)**:
  ```sql
  BEGIN;
  DROP INDEX IF EXISTS public.idx_bookings_active_slot_unique;
  DROP INDEX IF EXISTS public.idx_bookings_idempotency_key;
  ALTER TABLE public.bookings DROP COLUMN IF EXISTS idempotency_key;

  ALTER TABLE public.service_providers
    DROP COLUMN IF EXISTS schedule_updated_at,
    DROP COLUMN IF EXISTS special_hours,
    DROP COLUMN IF EXISTS unavailable_dates,
    DROP COLUMN IF EXISTS weekly_schedule;

  DROP TABLE IF EXISTS public.usability_test_sessions;
  DROP INDEX IF EXISTS public.idx_app_feedback_fingerprint;
  DROP INDEX IF EXISTS public.idx_app_feedback_status_priority;
  DROP INDEX IF EXISTS public.idx_app_feedback_user_created;
  ALTER TABLE public.app_feedback
    DROP COLUMN IF EXISTS submission_fingerprint,
    DROP COLUMN IF EXISTS updated_at,
    DROP COLUMN IF EXISTS resolved_at,
    DROP COLUMN IF EXISTS assigned_to,
    DROP COLUMN IF EXISTS resolution_notes,
    DROP COLUMN IF EXISTS user_response,
    DROP COLUMN IF EXISTS internal_notes,
    DROP COLUMN IF EXISTS priority,
    DROP COLUMN IF EXISTS status,
    DROP COLUMN IF EXISTS module_rating,
    DROP COLUMN IF EXISTS performance_rating,
    DROP COLUMN IF EXISTS navigation_rating,
    DROP COLUMN IF EXISTS ease_of_use_rating,
    DROP COLUMN IF EXISTS issue_type,
    DROP COLUMN IF EXISTS module;

  DELETE FROM public.schema_migrations
  WHERE name IN (
    '040_booking_concurrency_and_idempotency.sql',
    '041_provider_schedules.sql',
    '042_experience_feedback_management.sql'
  );
  COMMIT;
  ```
- **Option B — Full database restore**:
  ```powershell
  pg_restore --clean --if-exists --no-owner --no-acl --dbname="$env:DATABASE_URL" "$backupFile"
  ```
