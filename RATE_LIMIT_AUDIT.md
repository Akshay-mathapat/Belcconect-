# BelConnect — Rate Limiting Audit (`RATE_LIMIT_AUDIT.md`)

**Date**: 2026-12-30  
**Scope**: Complete audit of `frontend/src/app/api/`, `frontend/src/lib/rateLimit*.ts`, `backend/src/server.js`, and `database/migrations/021_login_rate_limits.sql`.

---

## 1. Existing Architecture Summary

- **Frontend Core**: `frontend/src/lib/rateLimit.ts` + `frontend/src/lib/rateLimitCore.ts`
- **Storage**: `PostgresRateLimitStore` (`public.rate_limits(key, points, expire_at)`) with atomic `INSERT ... ON CONFLICT DO UPDATE`, optional `UpstashRedisStore`, and `InMemoryStore` fallback.
- **Backend (`backend/src/server.js`)**: Express + Socket.IO server on Render. **Zero** HTTP or Socket.IO rate limiting currently implemented.

---

## 2. Systemic Vulnerabilities Identified

| ID | Vulnerability | Severity | Details |
|---|---|---|---|
| `RL-AUD-001` | Spoofable `X-Forwarded-For` & no IPv6 `/64` normalization | **Critical** | `getClientIp()` trusts the leftmost `x-forwarded-for` value (`forwarded.split(",")[0]`), allowing attackers to spoof arbitrary IPs. IPv6 `/64` subnets are not normalized. |
| `RL-AUD-002` | User login IP threshold too high (`120/min`) & no exponential backoff | **Critical** | `POST /api/auth/login` allows 120 req/min per IP and has no progressive `cooldown_until` backoff, enabling rapid credential stuffing. |
| `RL-AUD-003` | Security-critical auth routes fall back to per-instance memory | **High** | `auth/login` passes `fallbackToMemory=true, failClosed=false`, allowing limits to drift across Vercel serverless instances during DB issues. |
| `RL-AUD-004` | Missing rate limits on business-critical APIs | **High** | Bookings (create/cancel/reschedule), voice call initiation, chat messages, reviews, provider availability, provider search, push subscribe, live location, and abuse reports have no rate limits. |
| `RL-AUD-005` | Unprotected Render Socket.IO events | **High** | `backend/src/server.js` has no rate limiting on Socket.IO `chat:send_message`, `call:*`, `location:update`, or `booking:status_update`. |
| `RL-AUD-006` | Raw email PII stored in `rate_limits.key` | **Medium** | `rl:fail:email:<email>` stores plaintext emails in `rate_limits.key` instead of hashed identifiers. |
| `RL-AUD-007` | OTP challenge & forgot-password lack per-challenge / account bounds | **Medium** | `verify-reset-otp` has IP limit (`5/5m`) only; `forgot-password` lacks account-level throttling; `reset-password` is `10/5m` instead of `5/5m`. |
| `RL-AUD-008` | Inconsistent HTTP 429 payload & missing optional bot verification hook | **Low** | Missing `success: false`, `code: "RATE_LIMIT_EXCEEDED"`, `message`; no feature-flagged Turnstile verification hook for high-risk auth spikes. |

---

## 3. Route-by-Route Audit Table

### A. Authentication & Session Routes

| API Route | Current Limit | Storage | Key | Vulnerability / Gap | Severity | Recommended Change | Status |
|---|---|---|---|---|---|---|---|
| `POST /api/auth/login` | `120/60s` IP + `10/15m` email | PG + Memory fallback | IP + raw email | High IP limit, spoofable XFF, no exponential backoff, fail-open | Critical | `20/min` IP + hashed account key + progressive backoff + fail-closed `503` | Planned |
| `POST /api/admin/auth/login` | `5/15m` IP | PG (fail-open default) | IP | Spoofable XFF; fail-open on DB error | High | Keep `5/15m`, harden IP, fail-closed `503` | Planned |
| `POST /api/auth/register` | `5/5m` IP | PG | IP | Spoofable XFF; no fail-closed | High | Keep `5/5m`, harden IP, fail-closed `503` | Planned |
| `GET /api/auth/google` & `POST /api/auth/google/mobile/exchange` | `10/5m` IP | PG | IP | Spoofable XFF | Medium | Keep `10/5m`, harden IP | Planned |
| `POST /api/auth/forgot-password` | `5/15m` IP | PG | IP | No account-level restriction | Medium | Keep `5/15m` IP + add account-level limit (`5/15m`), fail-closed `503` | Planned |
| `POST /api/auth/verify-reset-otp` | `5/5m` IP | PG | IP | No per-OTP-challenge failure cap | High | Enforce max `5` failed attempts per OTP challenge + `5/5m` IP, fail-closed `503` | Planned |
| `POST /api/auth/reset-password` | `10/5m` IP | PG | IP | Slightly high (`10/5m`) | Medium | Tighten to `5/5m` IP, fail-closed `503` | Planned |
| `GET /api/auth/socket-ticket` | `30/60s` user | PG | `userId` | None (good) | Low | Retain `30/min` per authenticated user | Planned |
| `POST /api/auth/native-session` | `30/60s` user (`10/15m` contract) | PG | `userId` | Preserve contract | Low | Preserve compatibility | Planned |

### B. Maps & Location Routes (Preserved)

| API Route | Current Limit | Storage | Key | Vulnerability / Gap | Severity | Recommended Change | Status |
|---|---|---|---|---|---|---|---|
| `GET /api/location/directions` | `120/60s` IP, `60/60s` user | PG | IP + user | Spoofable XFF | Low | Retain `120/min` IP, `60/min` user | Planned |
| `GET /api/location/reverse-geocode` | `120/60s` IP, `60/60s` user | PG | IP + user | Spoofable XFF | Low | Retain `120/min` IP, `60/min` user | Planned |
| `GET /api/map-tile/[provider]/[z]/[x]/[y]` | `300/60s` IP, `300/60s` user | PG | IP + user | High DB write volume if hit often | Low | Retain `300/min` (memory-friendly / bounded) | Planned |
| `POST /api/areas/zero-results` | `30/60s` IP | PG | IP | None | Low | Retain `30/min` | Planned |

### C. Jobs, Uploads, Feedback & Account Routes

| API Route | Current Limit | Storage | Key | Vulnerability / Gap | Severity | Recommended Change | Status |
|---|---|---|---|---|---|---|---|
| `POST /api/jobs` | `20/1h` IP | PG | IP | None | Low | Retain `20/hour` | Planned |
| `POST /api/jobs/[id]/applications` | `10/1h` IP | PG | IP | None | Low | Retain `10/hour` | Planned |
| `POST /api/jobs/[id]/contact` | `5/1h` IP | PG | IP | None | Low | Retain `5/hour` | Planned |
| `POST /api/jobs/resume-upload` | `10/15m` IP | PG | IP | None | Low | Retain `10/15m` | Planned |
| `POST /api/upload` | `10/15m` IP | PG | IP | None | Low | Retain `10/15m` | Planned |
| `POST /api/feedback` | `10/15m` IP | PG | IP | None | Low | Retain `10/15m` | Planned |
| `POST /api/feedback/usability` | `15/15m` IP | PG | IP | None | Low | Retain `15/15m` | Planned |
| `POST /api/support` | `5/10m` IP | PG | IP | None | Low | Retain `5/10m` | Planned |
| `POST /api/account/delete` | `20/1h` IP, `5/1h` user | PG | IP + user | User limit `5/hr` vs `3/hr` | Medium | Tighten user limit to `3/hour`, fail-closed `503` | Planned |

### D. Missing Business-Critical APIs & Render Backend

| API Route / Event | Current Limit | Storage | Key | Vulnerability / Gap | Severity | Recommended Change | Status |
|---|---|---|---|---|---|---|---|
| `POST /api/bookings` | None | — | — | Booking spam | High | `10/5m` per user (idempotent replays exempt) | Planned |
| `PATCH /api/bookings/[id]` (Cancel / Reschedule) | None | — | — | Cancel/reschedule abuse | High | `10/5m` per user (cancel/reschedule actions) | Planned |
| `POST /api/calls` | None | — | — | Call & FCM push spam | High | `5/min` per user + `3/min` per caller-recipient pair | Planned |
| `POST /api/chat/conversations/[id]/messages` | None | — | — | Chat flood | Medium | `60/min` per user | Planned |
| `POST /api/bookings/[id]/reviews` | None | — | — | Review spam | Medium | `5/hour` per user | Planned |
| `PUT /api/provider/availability` | None | — | — | Schedule write spam | Medium | `30/min` per provider | Planned |
| `GET /api/services` | None | — | — | Scraping / search flood | Medium | `60/min` per IP/user | Planned |
| `POST /api/push/subscribe` | None | — | — | Subscription table spam | Medium | `10/5m` per user | Planned |
| `POST /api/bookings/[id]/*location*` | None | — | — | GPS endpoint flood | Medium | `120/min` per user | Planned |
| `POST /api/users/block` & `/report` | None | — | — | Abuse report spam | Medium | `5/hour` per user | Planned |
| Render `backend/src/server.js` Socket.IO | None | — | — | Direct socket flood bypasses Vercel | High | Per-socket/user sliding window on `chat:send_message`, `call:*`, `location:update`, `booking:status_update` | Planned |
