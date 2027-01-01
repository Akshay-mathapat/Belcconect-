# BelConnect — Connectivity & Automated Test Report

## 1. Automated Verification Executed

| Check | Command | Result | Scope / Notes |
| :--- | :--- | :--- | :--- |
| Calling reliability unit suite | `node --test tests/unit/calling-reliability.test.js` | **5/5 passed** | LiveKit JWT claim isolation, room uniqueness per `callId`, server/client token-relay stripping, `audioCaptureDefaults`, 25s grace period, mute preservation, `collectCallAudioStats`, Android service idempotency. |
| Full frontend unit suite | `node --test tests/unit/*.test.js` | **34/34 passed** | All 7 unit test files passed (0 failed, 0 skipped). |
| TypeScript check | `npx tsc --noEmit` | **Passed** | 0 errors. |
| Targeted ESLint | `npx eslint ...` (12 modified calling files + test) | **Passed** | 0 errors (56 pre-existing/test warnings). |
| Backend syntax check | `node -c backend/src/server.js` | **Passed** | Exit code 0. |
| Git diff hygiene | `git diff --check` | **Passed** | 0 whitespace/conflict errors. |
| Production Next.js build | `npm run build` | **Not re-run in sandbox** | Earlier sandbox run hit Windows `EPERM: mkdir .next\...`; run `npm run build` in your local PowerShell before pushing. |
| PostgreSQL integration & Playwright E2E | — | **Not run in agent shell** | `TEST_DATABASE_URL` and live browsers/devices are not active in this shell. |
