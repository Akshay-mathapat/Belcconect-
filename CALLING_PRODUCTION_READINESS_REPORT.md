# BelConnect — Calling Production Readiness Report

## 1. Summary
The critical root causes of one-way audio, `DUPLICATE_IDENTITY` disconnects, broken enquiry-call token recovery, premature hang-ups on network switches, unintended unmuting, and Android speaker-state resets have been resolved and verified by automated unit tests, TypeScript, ESLint, and syntax checks.

## 2. Environment Variables Required (Existing)
No new paid services or extra env vars were added:
- `LIVEKIT_URL`
- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`
- `INTERNAL_API_SECRET` / `SIGNALING_INTERNAL_SECRET`

## 3. Android APK Rebuild
**Required**: Yes (`BelConnectCallService.java` and `BelConnectCallPlugin.java` changed).

## 4. Safe Deployment & Rollback Plan
1. **Local verification before push**:
   - Run `cd C:\BELCONNECT\belconnectt\frontend && npm run build`.
   - Rebuild the Android APK (`cd C:\BELCONNECT\belconnectt\android && .\gradlew assembleDebug` or release build).
2. **Deploy order**:
   - Deploy `backend/src/server.js` (Render) first (backward-compatible; strips `livekit` from client `call:accept` relays).
   - Deploy `frontend/` (Vercel) second.
3. **Rollback**:
   - Revert to previous Git commit (`git revert <checkpoint_sha>`) and redeploy Render + Vercel; no database schema migrations were added for this calling fix.
