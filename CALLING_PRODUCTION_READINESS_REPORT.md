# BelConnect — Calling Production Readiness Report

## 1. Readiness Status
- **Code, Automated Unit Tests & Builds**: **Verified Passing** (34/34 frontend unit tests, `tsc --noEmit`, targeted ESLint, `node -c backend/src/server.js`, `npm run build`, and `.\gradlew.bat assembleDebug`).
- **Physical-Device Verification**: **Pending** — per acceptance criteria, BelConnect calling must **not** be declared fully production-ready until two-way clarity and connectivity are verified on physical devices ([CALLING_DEVICE_TEST_CHECKLIST.md](file:///C:/BELCONNECT/belconnectt/CALLING_DEVICE_TEST_CHECKLIST.md)).

## 2. Environment Variables & Migrations
- **Required Env Vars** (existing): `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `INTERNAL_API_SECRET` / `SIGNALING_INTERNAL_SECRET`.
- **Database Migrations**: **None required** for this calling update (stale-call reconciliation uses LiveKit `RoomServiceClient.listParticipants()`).
- **Android APK Rebuild**: **Required** (completed locally at `android/app/build/outputs/apk/debug/app-debug.apk`).

## 3. Safe Deployment & Rollback Plan (After Physical-Device Sign-off)
1. Deploy `backend/src/server.js` to Render first.
2. Deploy `frontend/` to Vercel second and distribute the rebuilt Android APK.
3. Rollback: `git revert <checkpoint_sha>` and redeploy Render + Vercel.
