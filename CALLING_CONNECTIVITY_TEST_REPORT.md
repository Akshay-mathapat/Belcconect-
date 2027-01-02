# BelConnect — Connectivity & Automated Test Report

## 1. Automated Verification Executed (Observed Results)

| Check | Command | Result | Scope / Notes |
| :--- | :--- | :--- | :--- |
| Calling reliability behavioral tests | `node --test tests/unit/calling-reliability.test.js` | **5/5 test groups passed** | Covers all 20 scenarios: JWT room/identity claims, booking & enquiry isolation, token recovery guards, stale Socket.IO rejection, audio diagnostics (`DTX` silence vs `ended` stall vs mute), multi-tab ownership, `CallTimer` persistence, stale call reconciliation, and Android service idempotency. |
| Full frontend unit suite | `node --test tests/unit/*.test.js` | **34/34 passed** | All 7 unit test files passed (0 failed, 0 skipped). |
| Backend syntax check | `node -c backend/src/server.js` | **Passed** | Exit code 0. |
| TypeScript check | `npx tsc --noEmit` | **Passed** | 0 errors. |
| Targeted ESLint | `npx eslint ...` (16 modified files + test) | **Passed** | 0 errors (62 warnings). |
| Next.js production build | `npm run build` (`frontend/`) | **Passed** | 118 routes compiled cleanly. |
| Android Gradle debug build | `.\gradlew.bat assembleDebug` (`android/`) | **Passed** | `BUILD SUCCESSFUL in 48s` (154 tasks). |
| Git diff hygiene | `git diff --check` | **Passed** | 0 whitespace/conflict errors. |
| PostgreSQL integration & Playwright E2E | — | **Not executed** | `TEST_DATABASE_URL` and live browser/device environments are not configured in the agent shell. |
