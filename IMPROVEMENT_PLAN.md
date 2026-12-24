# BelConnect — Controlled Improvement Plan

**Base Checkpoint**: Git commit `01da816` (+ audit docs checkpoint)  
**Rule**: Execute strictly one phase at a time, run regression tests after each phase, never touch production DB, and never push/deploy without explicit user approval.

---

## Phase 1 — Critical Bug Fixes & Security Hardening *(Completed — Verified)*
1. **Booking Concurrency & Lifecycle (`AUD-001`)**:
   - Wrap booking creation in `frontend/src/app/api/bookings/route.ts` in a PostgreSQL transaction (`BEGIN` / `COMMIT` / `ROLLBACK`) with `pg_advisory_xact_lock` keyed on `(provider_id, date)`.
   - Add migration `040_booking_concurrency_and_schedules.sql` adding a unique partial index on active bookings (`provider_id, date, time` where `status NOT IN ('Cancelled', 'Rejected', 'Declined', 'Expired')`) and an optional `idempotency_key` column.
   - Validate `date` (not in the past, valid `YYYY-MM-DD`) and `time`, use authoritative `service_providers.name` from DB (removing `"Ramesh Sharma"` fallback), and verify the requested service belongs to `validProviderId` when `serviceId` / `services` rows exist.
2. **Authentication & Session Privacy (`AUD-002`)**:
   - Remove `usersList` persistence from `frontend/src/store/useAuthStore.ts` `partialize`, clear all user/token/provider state on `logout()` and account switch, and ensure no stale session survives logout.
3. **PWA Caching & Privacy (`AUD-003`)**:
   - Update `frontend/public/sw.js` to never cache responses with `Cache-Control: private` or `no-store`, skip Next.js RSC (`?_rsc=` / `RSC: 1`) requests, and bump `CACHE_NAME` to `belconnect-cache-v4`.
4. **DB SSL & API Security (`AUD-006`)**:
   - Support `DATABASE_CA_CERT` in `db.ts` and `backend/src/server.js` (keeping Render-compatible fallback when CA cert is not provided), sanitize `500` error messages in API routes, and add rate limiting to `POST /api/feedback`.
5. **Regression Testing**: Run unit tests + `tsc --noEmit` + `git diff --check`.

---

## Phase 2 — Complete Functional Corrections
1. **Provider Calendar (`AUD-004`)**:
   - Rewrite `frontend/src/app/provider/calendar/page.tsx` to use real current month/year, working prev/next month controls, accurate weekday alignment, real booking counts/status pills per date, and date-filtered booking details.
2. **Server-Backed Working Hours (`AUD-005`)**:
   - Add `provider_schedules` (or JSONB schedule + `unavailable_dates` columns in migration `040`) and `GET`/`PUT /api/provider/schedule` (or extend `/api/provider/availability`), wire `availability/page.tsx` + `useProviderStore.ts` with real Save/loading/error states, and validate booking times against provider schedule.
3. **Profile Updates, Incomplete Buttons & Demo Data (`AUD-008`)**:
   - Audit and fix profile update confirmation/error handling across Customer, Provider, and Employer (`jobprovider`), fix any dead buttons/`href="#"`, and isolate any remaining demo data from production flows.
4. **Account Deletion Completeness (`AUD-007`)**:
   - Update `frontend/src/lib/accountDeletion.ts` to anonymize/purge `app_feedback` and `support_requests` for deleted users.
5. **Regression Testing**: Run unit tests + `tsc --noEmit` + `npm run build`.

---

## Phase 3 — UI/UX, i18n, Error Boundaries & Performance
1. Fill missing Hindi (`hi.json`) and Marathi (`mr.json`) translation keys.
2. Replace `alert()` popups with non-blocking toast notifications.
3. Add Next.js `error.tsx` and loading states with "Try again" recovery.
4. Audit mobile responsiveness (`320px`–`1440px`), dark mode, accessibility, and image/bundle/query performance (measuring before & after).

---

## Phase 4 — First-Party User Experience & Feedback Management System (`AUD-010`)
1. Add migration `041_feedback_management.sql` extending `app_feedback` with optional module ratings (registration, navigation, booking, calling/chat, location, mobile app, job portal), issue `status` (`New`, `Reviewed`, `In Progress`, `Resolved`, `Closed`), `priority`, `admin_notes`, `assigned_to`, `resolved_at`, `resolution_summary`.
2. Upgrade `/feedback` and `/api/feedback` with optional role-specific questions, skip support, rate limiting, and validation.
3. Add non-intrusive contextual feedback links after booking/service/application completion and in Account/Help.
4. Add Admin Feedback Management tab in `/admin` with real stats, role/module breakdowns, filters, search, pagination, status/priority/note updates, and CSV export.

---

## Phase 5 & Phase 6 — Comprehensive Automated Testing, Usability Plan & Final Reports
1. Expand unit, integration, and Playwright tests (Chromium, Firefox, WebKit, Android/iPhone viewports), accessibility (Lighthouse/axe), and isolated local load tests (k6).
2. Create `USER_EXPERIENCE_TEST_PLAN.md`, `USER_ACCEPTANCE_TEST_PLAN.md` (25-participant protocol), `BUG_FIX_REPORT.md`, `SECURITY_TEST_REPORT.md`, `PERFORMANCE_TEST_REPORT.md`, `TEST_REPORT.md`, and `TASKS.md`.


---

## Phase 2 Execution Status

| Issue | Status | Notes |
| --- | --- | --- |
| `AUD-004` | Completed | Dynamic IST calendar in `frontend/src/app/provider/calendar/page.tsx` + `calendarUtils.ts` |
| `AUD-005` | Completed (DB migration pending apply) | Migration `041_provider_schedules.sql` + API/UI/booking validation; run migration 041 on local `TEST_DATABASE_URL` and production when approved |
| `AUD-007` | Completed | `purgeFeedbackAndSupportForUser` wired for all 3 roles in `accountDeletion.ts` |
| `AUD-008` | Completed | Confirmed profile saves, employer support links wired, fake chat/contacts removed |
