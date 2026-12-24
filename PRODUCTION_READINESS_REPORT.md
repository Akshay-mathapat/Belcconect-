# BelConnect — Production Readiness Report

**Overall Assessment**: **Ready for Staging / Controlled Release** after applying Migrations `040`, `041`, and `042` and completing the 4 pending manual/environment items below.

## Verified Readiness Pillars

- **Core Business Logic & Concurrency**: 52/52 PostgreSQL integration tests passed across booking concurrency (`040`), provider schedules (`041`), auth/sessions, account deletion, and first-party feedback (`042`).
- **Security**: 67/67 write API route files pass CSRF call-ordering checks; admin routes enforce `__Host-admin_session` separation; backend `npm audit --omit=dev` has 0 vulnerabilities.
- **UI/UX, Cross-Browser & Load**: Chromium, Firefox, and WebKit pass with 0 `pageerror`s; 0 horizontal overflow across `320px`–`1440px`; `k6` 10–100 VUs passed 4,989/4,989 checks (`0.00%` error rate).

## Pending Before Full Production Sign-Off

1. Apply Migrations `040`, `041`, and `042` to production PostgreSQL (do **not** apply Migration `031`).
2. Configure `DATABASE_CA_CERT` in production for strict SSL verification (`rejectUnauthorized: true`).
3. Confirm final production domain for `android/app/src/main/assets/capacitor.config.json`.
4. Complete physical Android & iPhone device testing and review backlog items (`provider/reviews` reply UI, `provider/portfolio` editor, `@vercel/blob@3.x` upgrade for transitive `zod` advisory).

---

## Detailed Pre-Production Launch Checklist

- [ ] **Database Backup & Migrations**: Take a full Render PostgreSQL snapshot before running `040_booking_concurrency_and_idempotency.sql`, `041_provider_schedules.sql`, and `042_experience_feedback_management.sql`. Keep `031` held. Documented rollback: restore snapshot or drop added columns/indexes (`idx_bookings_active_slot_unique`, `idx_bookings_idempotency_key`, `weekly_schedule`, `usability_test_sessions`) only if emergency rollback is required.
- [ ] **Database SSL (`DATABASE_CA_CERT`)**: Set `DATABASE_CA_CERT` in Vercel & Render to Render's PostgreSQL CA certificate so `db.ts` enforces `rejectUnauthorized: true`.
- [ ] **Domain & Capacitor**: Confirm final production domain and update `android/app/src/main/assets/capacitor.config.json` (resolves `hardening.test.js:1314`).
- [ ] **Push & Auth Secrets**: Verify `VAPID_PUBLIC_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET` (>=32 chars), `INTERNAL_API_SECRET` === `SIGNALING_INTERNAL_SECRET`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `LIVEKIT_*`, and `GOOGLE_*` in Vercel/Render.
- [ ] **Physical Device Testing**: Execute manual Android APK + iPhone Safari PWA checklists in [ANDROID_PWA_TEST_REPORT.md](file:///C:/BELCONNECT/belconnectt/ANDROID_PWA_TEST_REPORT.md).
- [ ] **Post-Deploy Smoke & Rollback**: Run `npm run smoke` against staging/production URL; if critical regression occurs, roll back Vercel deployment alias immediately and restore DB snapshot if schema rollback is needed.
