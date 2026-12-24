# BelConnect — Application Audit Report

**Audit Date**: 2026-12-24  
**Base Commit**: `01da816` (`main`)  
**Scope**: Full-stack audit of `frontend/` (Next.js App Router + TypeScript), `backend/` (Node/Express/Socket.IO), `database/` & `migrations/` (PostgreSQL), `frontend/public/sw.js` (PWA), and `android/` (Capacitor).

---

## Executive Summary

BelConnect has a solid core architecture (opaque server-side PostgreSQL sessions, CSRF origin enforcement, private Vercel Blob attachments, direct admin provider verification, and single-use Socket.IO tickets). However, independent verification of the current codebase identified **11 confirmed issues** across concurrency, session privacy, PWA caching, server-backed scheduling, hardcoded UI data, and first-party feedback management.

| Severity | Count |
| :--- | :---: |
| **Critical** | 1 |
| **High** | 4 |
| **Medium** | 5 |
| **Low** | 1 |
| **Total** | **11** |

*(Note: All findings below were verified directly against the current source files; no assumptions were carried over from older audit documents.)*

---

## Verified Issues

### AUD-001 — Booking Concurrency, Race Conditions & Client-Trusted Fields
- **Severity**: **Critical**
- **Module**: Bookings API
- **Affected File**: `frontend/src/app/api/bookings/route.ts`
- **Root Cause**:
  1. `POST /api/bookings` runs `SELECT id FROM bookings ...` (`existingCheck`) and `INSERT INTO bookings` as separate non-transactional queries without `pg_advisory_xact_lock` or a unique partial index, allowing simultaneous double bookings.
  2. No idempotency key or short-window duplicate guard against rapid double-clicks.
  3. Past dates and invalid date/time strings are not rejected.
  4. Client-supplied `providerName` is trusted (`providerName || "Ramesh Sharma"`) instead of using `service_providers.name`.
  5. `services` lookup (`SELECT category FROM services WHERE name = $1 ...`) does not verify `provider_id = validProviderId`, allowing a customer to book a service not offered by that provider.
  6. Booking time is not validated against provider working hours / holidays.
- **Expected Behavior**: Atomic transaction with advisory lock + unique active-slot constraint, idempotency, date/time validation, authoritative DB provider/service lookup, and schedule validation.
- **Status**: **Resolved** in Phase 1 (`040_booking_concurrency_and_idempotency.sql`, `bookings/route.ts`, `book/page.tsx`)

### AUD-002 — `useAuthStore` Persists `usersList` and Auth Token in `localStorage`
- **Severity**: **High**
- **Module**: Authentication & Session State
- **Affected File**: `frontend/src/store/useAuthStore.ts`
- **Root Cause**: `persist` `partialize` stores `usersList` and `currentUser.token` in `localStorage`, and `logout()` does not clear `usersList`, retaining prior account metadata on shared devices.
- **Expected Behavior**: Only minimal non-sensitive active user state (or session-validated state) is kept, and logout/account-switch clears all previous user data.
- **Status**: **Resolved** in Phase 1 (`useAuthStore.ts`)

### AUD-003 — Service Worker Does Not Check `Cache-Control: private` / `no-store` or RSC Requests
- **Severity**: **High**
- **Module**: PWA Caching & Privacy
- **Affected File**: `frontend/public/sw.js`
- **Root Cause**: While `PRIVATE_OR_SENSITIVE_PREFIXES` bypasses `/api/` and authenticated routes, `fetch` handler does not inspect `networkResponse.headers.get("Cache-Control")` for `private` or `no-store` and does not explicitly skip Next.js RSC (`?_rsc=` / `RSC: 1`) payloads.
- **Expected Behavior**: Never cache `private`, `no-store`, or RSC/personalized responses, and bump cache version to purge legacy entries.
- **Status**: **Resolved** in Phase 1 (`frontend/public/sw.js`)

### AUD-004 — Provider Calendar Uses Hardcoded Month, Dates & Sample Indicators
- **Severity**: **High**
- **Module**: Service Provider Dashboard
- **Affected File**: `frontend/src/app/provider/calendar/page.tsx`
- **Root Cause**: Renders a static `"july2026"` 31-day grid with hardcoded badges on days `28`, `29`, `30`, non-functional prev/next buttons, and `bookings.slice(0, 3)` instead of filtering real bookings by month and date.
- **Expected Behavior**: Dynamic current month/year, working navigation, weekday-aligned calendar grid, real per-date booking counts/statuses, and filtered appointment list.
- **Status**: Open (Planned in Phase 2A)

### AUD-005 — Provider Weekly Working Hours Are Not Persisted to PostgreSQL
- **Severity**: **High**
- **Module**: Service Provider Availability
- **Affected Files**: `frontend/src/app/provider/availability/page.tsx`, `frontend/src/store/useProviderStore.ts`, `frontend/src/app/api/provider/availability/route.ts`
- **Root Cause**: `handleSave` only sets a 2-second local `savedSuccess` flag; weekly schedule, break times, and unavailable dates exist only in `localStorage` and are never validated during customer booking.
- **Expected Behavior**: Server-backed schedule storage in PostgreSQL, cross-device sync, save/loading/error feedback, and booking-time schedule validation.
- **Status**: Open (Planned in Phase 2B)

### AUD-006 — Database SSL Uses `rejectUnauthorized: false` & API Error Leakage
- **Severity**: **Medium**
- **Module**: Database & API Security
- **Affected Files**: `frontend/src/lib/db.ts`, `backend/src/server.js`, `frontend/src/lib/session.ts`, `frontend/src/app/api/provider/availability/route.ts`, `frontend/src/app/api/feedback/route.ts`
- **Root Cause**: Cloud SSL config always sets `rejectUnauthorized: false` without supporting a configured CA certificate (`DATABASE_CA_CERT`), and a few routes return raw `error.message` on `500` errors. `POST /api/feedback` also lacks rate limiting.
- **Expected Behavior**: Support verified CA certificate when configured, sanitize `500` error messages, and rate-limit `/api/feedback`.
- **Status**: **Resolved** in Phase 1 (`db.ts`, `backend/src/server.js`, `api/feedback/route.ts`, `api/provider/availability/route.ts`)

### AUD-007 — Account Deletion Does Not Purge `app_feedback` or `support_requests`
- **Severity**: **Medium**
- **Module**: Account Deletion & Privacy
- **Affected File**: `frontend/src/lib/accountDeletion.ts`
- **Root Cause**: `performAccountDeletionTx` deletes bookings, chats, calls, notifications, resumes, and legacy KYC records, but does not anonymize/delete user-linked rows in `app_feedback` or `support_requests`.
- **Expected Behavior**: Anonymize or delete user-identifying feedback/support records during account deletion.
- **Status**: Open (Planned in Phase 2F)

### AUD-008 — Incomplete Links/Actions & Demo Data Audit Needed Across Dashboards
- **Severity**: **Medium**
- **Module**: Customer, Provider & Employer Dashboards
- **Affected Files**: `frontend/src/lib/mockData.ts`, `frontend/src/app/jobprovider/`, `frontend/src/app/provider/`
- **Root Cause**: Potential placeholder statistics, non-functional actions, and `alert()` popups remain in dashboards and need systematic cleanup.
- **Status**: Open (Planned in Phase 2D & 2E)

### AUD-009 — Missing `error.tsx` Boundaries, `alert()` Popups & Translation Gaps
- **Severity**: **Medium**
- **Module**: UX, Error Handling & i18n
- **Affected Files**: `frontend/src/app/`, `frontend/src/lib/translations/{hi,mr}.json`
- **Root Cause**: No `error.tsx` boundaries with "Try again" recovery, ~44 `alert()` popups blocking mobile/PWA UI, and incomplete Hindi/Marathi keys.
- **Status**: Open (Planned in Phase 3)

### AUD-010 — First-Party Feedback & Issue Management System Incomplete
- **Severity**: **Medium**
- **Module**: Feedback & UX Management
- **Affected Files**: `frontend/src/app/feedback/page.tsx`, `frontend/src/app/api/feedback/route.ts`, `frontend/src/app/admin/page.tsx`, `migrations/016_phase3_trust_safety_reviews.sql`
- **Root Cause**: `app_feedback` lacks role-specific module ratings, priority, status workflow (`New`/`Reviewed`/`In Progress`/`Resolved`/`Closed`), admin notes, assignee, CSV export, and contextual post-task prompts.
- **Status**: Open (Planned in Phase 4)

### AUD-011 — Local Test Database (`TEST_DATABASE_URL`) & Capacitor Domain Assertion
- **Severity**: **Low**
- **Module**: Local QA & Android Capacitor Config
- **Affected Files**: `.env` (session-configured by user), `android/app/src/main/assets/capacitor.config.json`
- **Root Cause**:
  1. `TEST_DATABASE_URL` was temporarily configured by the user in their local PowerShell session (`belconnect_test` on `127.0.0.1:5432`, PostgreSQL 18.4); all 37 active migrations (including `040`) and all real DB integration tests passed (`42/42`).
  2. `android/app/src/main/assets/capacitor.config.json` contains `"url": "https://belcconect.vercel.app"` (generated by `npx cap sync android`), causing 1 remaining assertion failure in `hardening.test.js` line 1346; intentionally held until the user confirms the production domain.
- **Status**: `TEST_DATABASE_URL` verified in user's local session; Capacitor URL change held pending user domain confirmation.

---

## Already Verified & Healthy Components
- Direct Admin Provider Approval flow (`01da816`): eKYC/selfie upload removed, `/api/admin/providers/[id]/approve` requires verification note, unapproved providers blocked from search, bookings, new calls, and new chats while active bookings remain unaffected.
- Microsoft Clarity completely removed (`c8e2c61`): zero third-party behavioral tracking.
- Internal secret authorization hardened (`f90971e`): timing-safe comparison, no hardcoded fallback secrets, chat socket participant checks enforced.
- Upload size limits (`28280fe`): client image compression + 4 MB server limit compatible with Vercel.


---

## Phase 2 — Complete Functional Corrections (`AUD-004`, `AUD-005`, `AUD-007`, `AUD-008`)

- **AUD-004 (Dynamic Provider Calendar)**: **Resolved** — Replaced hardcoded month/year/dates in `frontend/src/app/provider/calendar/page.tsx` with `Asia/Kolkata` timezone helpers (`frontend/src/lib/calendarUtils.ts`), functional Prev/Next/Today navigation, leap-year support, database-backed date counts and status breakdowns, and loading/error/empty states.
- **AUD-005 (Server-Backed Provider Working Hours)**: **Implemented (Migration 041 pending DB apply)** — Added `database/migrations/041_provider_schedules.sql` (synced to `migrations/041_provider_schedules.sql`), `frontend/src/lib/providerSchedule.ts`, updated `GET`/`PUT` `/api/provider/availability`, enforced schedule + availability checks inside `/api/bookings` transaction, removed `localStorage` schedule persistence from `useProviderStore.ts`, and updated `frontend/src/app/provider/availability/page.tsx` with weekly hours, breaks, unavailable dates, special date hours, and non-blocking conflict warnings. Existing providers with `weekly_schedule IS NULL` remain bookable by default.
- **AUD-007 (Account Deletion Completeness)**: **Resolved** — Added `purgeFeedbackAndSupportForUser` in `frontend/src/lib/accountDeletion.ts` to delete `app_feedback` and `support_requests` scoped strictly to `user_id = $1` (using `SAVEPOINT`s) across `customer`, `service_provider`, and `job_provider` deletion paths.
- **AUD-008 (Profile Updates, Incomplete Actions & Demo Data)**: **Resolved** — Updated `useAuthStore.ts` `updateProfile` to await `/api/auth/sync` and only update client state on `res.ok`; added name validation in `/api/auth/sync`; added loading/disabled/error/confirmed-success states to `account/page.tsx` and `provider/profile/page.tsx`; removed fake `initialConversations` from `useProviderStore.ts`; removed invented helpline/email and wired employer support buttons in `HelpPanel.tsx` to `/jobprovider/messages`, `/support`, and `/help`.

### Remaining Unfinished Items Noted During Phase 2 Verification

- **`provider/reviews/page.tsx` Review Reply**: `replyToReview` and `replyInput` are imported/declared in `frontend/src/app/provider/reviews/page.tsx`, but the reply input UI and backend reply persistence are not yet rendered/implemented.
- **`provider/portfolio/page.tsx`**: Redirects to `/provider` (no standalone portfolio editor).
- **Live PostgreSQL Integration Execution**: `TEST_DATABASE_URL` is configured only in the user's PowerShell session (not in `.env` or agent shell), so `tests/integration/phase2-real-db.test.js` and the Phase 1 PostgreSQL integration suites must be executed in that PowerShell session.
