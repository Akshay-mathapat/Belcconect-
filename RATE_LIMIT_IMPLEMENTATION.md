# BelConnect — Rate Limiting Implementation Summary

## 1. Architecture Overview

BelConnect now uses a centralized, PostgreSQL-backed rate-limiting architecture (`public.rate_limits`) with optional Upstash Redis acceleration (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) and in-memory fallback strictly reserved for non-critical endpoints (`fallbackToMemory: true`).

### Core Modules
- **[rateLimitConfig.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/rateLimitConfig.ts)**: Centralized `RATE_LIMIT_POLICIES` registry, `getExponentialBackoffSeconds()`, and `isTurnstileEnabled()`.
- **[rateLimitCore.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/rateLimitCore.ts)**:
  - `normalizeIpAddress()`: Strips IPv4-mapped `::ffff:` prefixes, strips `:port` on IPv4/bracketed IPv6, and normalizes IPv6 addresses to `/64` prefixes.
  - `getClientIp()`: Prefers platform-verified headers (`x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`) and falls back to the rightmost hop of `x-forwarded-for`.
  - `hashAccountIdentifier()`: SHA-256 hashes normalized account identifiers so raw emails are never persisted as rate-limit keys.
  - `checkAccountCooldown()` & `recordLoginFailure()` / `recordLoginSuccess()`: Non-blocking PostgreSQL `cooldown_until` exponential backoff (`0s` for attempts 1–3, `2s`, `4s`, `8s`, `16s`, `32s`, `60s` cap for 9+) and automatic counter reset on successful login.
  - Fail-closed handling (`failClosed: true`, `fallbackToMemory: false`) returning `serviceUnavailable: true` when the backing store is unreachable on critical auth/account routes.
- **[rateLimit.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/rateLimit.ts)**: `enforcePolicyRateLimit()`, `buildRateLimitExceededResponse()`, and `buildRateLimitUnavailableResponse()` returning standardized `429` (`{ success: false, code: "RATE_LIMIT_EXCEEDED", message, error, retryAfter }`) and `503` (`{ success: false, code: "RATE_LIMIT_UNAVAILABLE", message, error, retryAfter }`) JSON payloads with `Retry-After` and `X-RateLimit-*` headers.
- **[turnstile.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/turnstile.ts)**: Optional, feature-flagged (`TURNSTILE_ENABLED=true`) Cloudflare Turnstile verification with SHA-256 single-use token replay prevention.
- **[043_rate_limit_hardening.sql](file:///C:/BELCONNECT/belconnectt/database/migrations/043_rate_limit_hardening.sql)** (mirrored to `migrations/043_rate_limit_hardening.sql`): Adds `cooldown_until TIMESTAMPTZ`, `updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP`, and `idx_rate_limits_cooldown_until`.

## 2. Hardened Routes & Policies

| Endpoint / Event | Policy ID | Limit & Window | Key Strategy | Failure Mode |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/auth/login` | `authLoginIp` | 20 / 60s | Normalized IP | Fail-closed (503) |
| `POST /api/auth/login` | `authLoginAccount` | 10 failures / 15m + backoff | Hashed email | Fail-closed (503) |
| `POST /api/admin/auth/login` | `adminLogin` | 5 / 15m + backoff | Normalized IP + hashed admin email | Fail-closed (503) |
| `POST /api/auth/register` | `authRegister` | 5 / 5m | Normalized IP | Fail-closed (503) |
| `POST /api/auth/forgot-password` | `forgotPasswordIp`, `forgotPasswordAccount` | 5 / 15m (IP & account) | Normalized IP + hashed email | Fail-closed (503) |
| `POST /api/auth/verify-reset-otp` | `verifyResetOtpIp`, `verifyResetOtpChallenge` | 5 / 5m (IP), 5 / 15m (challenge) | Normalized IP + hashed email | Fail-closed (503) |
| `POST /api/auth/reset-password` | `resetPassword` | 5 / 5m | Normalized IP | Fail-closed (503) |
| `POST /api/account/delete` | `accountDeleteIp`, `accountDeleteUser` | 20 / 1h (IP), 3 / 1h (user) | Normalized IP + `userId` | Fail-closed (503) |
| `POST /api/bookings` | `bookingCreate` | 10 / 5m | `userId` | Fail-closed (503) |
| `PATCH /api/bookings/[id]` (cancel/reschedule) | `bookingCancelReschedule` | 10 / 5m | `userId` | Fail-closed (503) |
| `POST /api/calls` | `callInitiateUser`, `callInitiatePair` | 5 / 60s (user), 3 / 60s (pair) | `userId` + `caller:receiver` | Fail-closed (503) |
| `GET/POST /api/chat/conversations/[id]/messages` | `chatMessage` | 60 / 60s | `userId` | Memory fallback |
| `POST /api/bookings/[id]/reviews` | `reviewSubmit` | 5 / 1h | `userId` | Fail-closed (503) |
| `GET/PATCH/PUT /api/provider/availability` | `providerAvailability` | 30 / 60s | `userId` | Memory fallback |
| `GET /api/services` | `providerSearch` | 60 / 60s | Normalized IP | Memory fallback |
| `POST/DELETE /api/push/subscribe` | `pushSubscribe` | 10 / 5m | `userId` | Memory fallback |
| `POST /api/bookings/[id]/provider-location`, `provider-location-native`, `customer-location` | `liveLocationUpdate` | 120 / 60s | `userId` | Memory fallback |
| `POST /api/users/block`, `bookings/[id]/report`, `calls/[id]/report` | `reportAbuse` | 5 / 1h | `userId` | Fail-closed (503) |

## 3. Render Backend Socket.IO Hardening ([server.js](file:///C:/BELCONNECT/belconnectt/backend/src/server.js))

- `call:initiate` / `call:ring`: 5 / 60s per socket/user (`socketRateMap` via `checkSocketRateLimit()`). Accept/reject/end/busy and internal relays remain unthrottled.
- `provider:location:update` & `customer:location:update`: 120 / 60s.
- `booking:status_update`: 30 / 60s.
- `chat:send_message`: 60 / 60s.
