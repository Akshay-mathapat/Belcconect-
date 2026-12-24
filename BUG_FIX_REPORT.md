# BelConnect — Bug Fix Report (Phase 1)

**Checkpoint Base**: `6579cd8`  
**Phase**: Phase 1 — Critical Bug Fixes & Security Hardening  

---

## Resolved Issues

### AUD-001 — Booking Concurrency, Idempotency & Validation
- **Module**: Bookings API & Client Booking Flow
- **Affected Files**: `frontend/src/app/api/bookings/route.ts`, `frontend/src/app/book/page.tsx`, `database/migrations/040_booking_concurrency_and_idempotency.sql`, `migrations/040_booking_concurrency_and_idempotency.sql`
- **Root Cause**: Non-transactional slot check + insert allowed simultaneous double bookings; no idempotency key; no past-date/invalid-time validation; trusted client `providerName` (with hardcoded `"Ramesh Sharma"` fallback); `services` lookup did not verify `provider_id`.
- **Correction**:
  - Added PostgreSQL transaction (`BEGIN` / `COMMIT` / `ROLLBACK`) with `pg_advisory_xact_lock` on `(provider_id, date, time)` and migration `040` adding `idempotency_key` + unique partial index `idx_bookings_active_slot_unique` (excluding `cancelled`, `rejected`, `declined`, `expired`, `providernoshow`, `customernoshow`, `completed` so rebooking after cancellation works).
  - Validated `YYYY-MM-DD` date (`>= today` in `Asia/Kolkata`) and non-empty time slot.
  - Fetched authoritative `service_providers.name` and verified the requested service against `services WHERE provider_id = $1`.
  - Added `x-idempotency-key` / `idempotencyKey` support in `/api/bookings` and `/book` (returning `409 Conflict` if an idempotency key is reused with different provider/date/time/service).
  - **Migration `040` Rollback / Recovery**:
    ```sql
    DROP INDEX IF EXISTS public.idx_bookings_active_slot_unique;
    DROP INDEX IF EXISTS public.idx_bookings_idempotency_key;
    ALTER TABLE public.bookings DROP COLUMN IF EXISTS idempotency_key;
    ```
- **Verification**: `tests/unit/phase1-audit-fixes.test.js`, `tests/unit/hardening.test.js` Sections 4 & 9, `tests/integration/phase1-booking-concurrency.test.js` (**5/5 passed** against local PostgreSQL 18.4 `belconnect_test` after applying migration `040`), `tsc --noEmit`, `npm run build`.
- **Status**: **Resolved & Verified** (migration `040` and live concurrency tests passed on isolated local test DB; production DB untouched).

### AUD-002 — Authentication Store Privacy
- **Module**: Client Auth State
- **Affected File**: `frontend/src/store/useAuthStore.ts`
- **Root Cause**: `persist` stored `usersList` and `currentUser.token` in `localStorage`, and `logout()` did not clear `usersList`.
- **Correction**: Removed `usersList` from `partialize`, cleared `usersList: []` on `logout()`, replaced `usersList` accumulation with `[user]` on login/register, and omitted `token` from `localStorage` persistence on web/PWA while preserving native Android token support (`nativeCallBridge.isNative()`).
- **Verification**: `tests/unit/phase1-audit-fixes.test.js`, `tests/unit/phase3a-auth.test.js`, `tests/unit/session-engine.test.js`.
- **Status**: Resolved.

### AUD-003 — PWA Caching Privacy
- **Module**: Service Worker
- **Affected File**: `frontend/public/sw.js`
- **Root Cause**: `fetch` handler did not check `Cache-Control: private` / `no-store` or `Set-Cookie` headers and did not explicitly skip Next.js RSC (`?_rsc=` / `RSC: 1` / `text/x-component`) requests.
- **Correction**: Bumped `CACHE_NAME` to `belconnect-cache-v4` to invalidate outdated caches, added explicit RSC bypass, and enforced `!cacheControl.includes("private") && !cacheControl.includes("no-store") && !hasSetCookie` before caching allowlisted public HTML routes.
- **Verification**: `tests/unit/pwa.test.js` (`7/7`), `tests/unit/phase1-audit-fixes.test.js`, Playwright browser check against `127.0.0.1:3098`.
- **Status**: Resolved.

### AUD-006 — DB SSL CA Support, Error Sanitization & Feedback Rate Limiting
- **Module**: Database & API Security
- **Affected Files**: `frontend/src/lib/db.ts`, `backend/src/server.js`, `frontend/src/app/api/feedback/route.ts`, `frontend/src/app/api/provider/availability/route.ts`
- **Root Cause**: Cloud SSL always used `rejectUnauthorized: false` without supporting `DATABASE_CA_CERT`; `/api/feedback` lacked rate limiting; `/api/feedback` and `/api/provider/availability` returned raw `error.message` on `500` errors.
- **Correction**: Added `DATABASE_CA_CERT` support (`rejectUnauthorized: true` when CA is configured, Render-compatible fallback when unset), added `checkRateLimit(request, 10, 15 * 60 * 1000)` to `POST /api/feedback`, and sanitized `500` error responses.
- **Verification**: `tests/unit/phase1-audit-fixes.test.js`, `tests/unit/db-guard.test.js` (`4/4`), `node -c backend/src/server.js`, `tsc --noEmit`.
- **Status**: Resolved.


---

## Phase 2 Bug Fixes (`AUD-004`, `AUD-005`, `AUD-007`, `AUD-008`)

1. **`AUD-004` (`frontend/src/lib/calendarUtils.ts`, `frontend/src/app/provider/calendar/page.tsx`)**: Replaced static calendar dates with `Asia/Kolkata` date math, leap-year handling, Prev/Next/Today navigation, and real booking counts/filters.
2. **`AUD-005` (`041_provider_schedules.sql`, `frontend/src/lib/providerSchedule.ts`, `/api/provider/availability`, `/api/bookings`, `useProviderStore.ts`, `provider/availability/page.tsx`)**: Persisted weekly hours, breaks, unavailable dates, and special date hours in PostgreSQL; enforced schedule validation during transactional booking creation while keeping `NULL`-schedule providers bookable.
3. **`AUD-007` (`frontend/src/lib/accountDeletion.ts`)**: Added `purgeFeedbackAndSupportForUser(client, userId)` using `SAVEPOINT`s across `customer`, `service_provider`, and `job_provider` deletion paths.
4. **`AUD-008` (`/api/auth/sync`, `useAuthStore.ts`, `account/page.tsx`, `provider/profile/page.tsx`, `useProviderStore.ts`, `HelpPanel.tsx`)**: Made profile saves await server confirmation before showing success or mutating store state; removed demo `initialConversations` and invented employer support contacts; wired employer support actions to `/jobprovider/messages`, `/support`, and `/help`.

---

## Phase 5 Bug Fixes

1. **`SEC-001` (`frontend/src/app/api/areas/zero-results/route.ts`)**: Added `assertCsrfOrigin(request)` at the start of `POST` and sanitized `500` error response.
2. **`SEC-002` (`frontend/src/app/api/provider/areas/route.ts`)**: Added direct `assertCsrfOrigin(request)` calls in `PUT`/`PATCH` and sanitized `500` error responses in `GET`/`PUT`/`PATCH`.
3. **`FEEDBACK-ADMIN-USABILITY` (`frontend/src/app/api/admin/feedback/usability/route.ts`, `AdminFeedbackPanel.tsx`)**: Added `/api/admin/feedback/usability` so admin sessions (`__Host-admin_session`) can read usability test sessions cleanly.
