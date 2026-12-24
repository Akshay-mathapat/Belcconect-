# BelConnect — Security Test Report (Phase 1)

**Test Date**: 2026-12-24  
**Scope**: Phase 1 security & concurrency hardening (`AUD-001`, `AUD-002`, `AUD-003`, `AUD-006`)

---

## Security Controls Verified

| Control | Test / Method | Result |
| :--- | :--- | :--- |
| Booking advisory lock & active-slot partial unique index | `tests/unit/phase1-audit-fixes.test.js` | Passed (`2/2`) |
| Auth store omits `usersList` & web `token` from `localStorage`, preserves native Android | `tests/unit/phase1-audit-fixes.test.js`, `phase3a-auth.test.js`, `session-engine.test.js` | Passed |
| Server-side opaque sessions & Bearer token `client='android'` enforcement | `tests/unit/phase3a-auth.test.js` | Passed (`6/6`) |
| Backend internal secret timing-safe check & chat socket participant auth | `tests/unit/phase1-backend-security.test.js` | Passed (`4/4`) |
| PWA Service Worker bypasses `/api/*`, private routes, RSC payloads, `private`/`no-store` headers | `tests/unit/pwa.test.js`, Playwright (`127.0.0.1:3098`) | Passed |
| `db.ts` test-mode remote-host guard & `DATABASE_CA_CERT` (`rejectUnauthorized: true`) | `tests/unit/db-guard.test.js`, `phase1-audit-fixes.test.js` | Passed (`5/5`) |
| `useAuthStore` `onRehydrateStorage` upgrade scrubbing (`usersList` & web `token`) | `tests/unit/phase1-audit-fixes.test.js`, Playwright (`127.0.0.1:3098`) | Passed |
| `/api/feedback` rate limiting & sanitized `500` errors | `tests/unit/phase1-audit-fixes.test.js` | Passed |

| Live PostgreSQL Booking Concurrency & Migration `040` (`belconnect_test`) | `tests/integration/phase1-booking-concurrency.test.js` | **Passed (`5/5`)** |
| Live PostgreSQL & Socket.IO Ticket Auth | `tests/integration/phase1-real-db.test.js` | **Passed (`16/16`)** |
| Live Authentication & Session Integration | `tests/integration/phase2-auth.test.js` | **Passed (`9/9`)** |
| Live PostgreSQL Session Engine | `tests/integration/session-postgres.test.js` | **Passed (`12/12`)** |

## Pending Items
- **Production SSL Certificate Validation (`DATABASE_CA_CERT`)**: Code support (`rejectUnauthorized: true` when `DATABASE_CA_CERT` is set) is verified in unit tests; production Render/Vercel env still falls back to `rejectUnauthorized: false` until `DATABASE_CA_CERT` is configured.
- **Physical Android / iPhone Device Testing**: Pending real-device testing.


---

## Phase 2 Security & Privacy Notes

- **`AUD-005` Schedule Authorization**: `GET` and `PUT /api/provider/availability` enforce authenticated provider ownership; booking slot validation runs inside the `pg_advisory_xact_lock` transaction in `/api/bookings`.
- **`AUD-007` Deletion Isolation**: `purgeFeedbackAndSupportForUser` restricts deletions to `WHERE user_id = $1` inside the atomic account deletion transaction.
- **`AUD-008` Input & State Integrity**: `/api/auth/sync` validates `name` length (`>= 2` chars) and phone format; `useAuthStore.updateProfile` no longer mutates local state optimistically when the server rejects an update.

---

## Phase 5 Security Audit Update

- **CSRF Write Route Audit (`scripts/audit-csrf-write-routes.js`)**: Discovered and fixed 3 missing `assertCsrfOrigin(request)` calls (`/api/areas/zero-results` `POST`, `/api/provider/areas` `PUT`/`PATCH`) and sanitized `500` error messages. **67/67 write route files now pass**.
- **Security Headers (`127.0.0.1:3097`)**: `Content-Security-Policy` present, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Dependency Audit (`npm audit --omit=dev --audit-level=high`)**: Backend `0` vulnerabilities; Frontend `10` transitive vulnerabilities (6 moderate `glob`/`minimatch` in `@google-cloud/firestore-api`, 4 high `zod <4.6.6` in `@vercel/blob@2.x` requiring breaking `@vercel/blob@3.0.1` upgrade).
- **Database SSL**: `DATABASE_CA_CERT` support is verified in `db.ts`; production CA certificate configuration remains pending.

### Dependency Vulnerability Breakdown (`npm audit --omit=dev`)

- **Before & After Safe Fix**: `npm audit fix` (without `--force`) left **10 production vulnerabilities** (`6` moderate, `4` high) because all 10 sit inside major-version or upstream transitive trees:
  1. `glob` (`9.0.0 - 13.0.7`, `GHSA-3g3m-2fjr-6pw4`) & `minimatch` (`7.0.0 - 11.0.7`, `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`): 6 moderate findings via `@google-cloud/firestore-api` -> `rimraf`/`gaxios`/`google-gax` (transitive of `firebase-admin`). **Not reachable at runtime**: BelConnect uses `firebase-admin` solely for FCM push notifications (`messaging().sendEachForMulticast()`), never Firestore filesystem globbing.
  2. `zod` (`<4.6.6`, `GHSA-mrhx-c7xc-m3w5`): 4 high findings via `@vercel/cli-config <=0.3.5` -> `@vercel/oidc` -> `@vercel/blob@2.8.0`. Resolving requires breaking upgrade `@vercel/blob@3.0.1` (`npm audit fix --force`, deferred pending upload/storage regression approval).
  3. `tar` (`<=8.0.1`, high): devDependency only via `@capacitor/cli`, not shipped in production runtime.
- **OWASP ZAP**: Not installed locally; automated security checks covered via `audit-csrf-write-routes.js` (67/67 pass), `tests/unit/hardening.test.js`, `phase4-feedback-system.test.js`, and PostgreSQL isolation suites.
