# BelConnect — Voice Calling Audit Report

## 1. Scope
Audited the full voice-calling stack across:
- **LiveKit & Call APIs**: [livekitToken.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/livekitToken.ts), [calls.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/calls.ts), [token/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/livekit/token/route.ts), [calls/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/route.ts), [calls/[id]/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/route.ts), [accept/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/accept/route.ts), [active/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/active/route.ts), [end/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/end/route.ts).
- **Socket.IO Signaling**: [server.js](file:///C:/BELCONNECT/belconnectt/backend/src/server.js).
- **Calling UI, Diagnostics & Ownership**: [CallProvider.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallProvider.tsx), [LiveKitVoiceCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/LiveKitVoiceCall.tsx), [CallTimer.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallTimer.tsx), [callDiagnostics.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/callDiagnostics.ts), [callMediaOwnership.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/callMediaOwnership.ts).
- **Android Native**: [BelConnectCallService.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java), [BelConnectCallPlugin.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallPlugin.java), [nativeCallBridge.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/nativeCallBridge.ts).

## 2. Issues Discovered (11 Total: 5 Critical, 4 High, 2 Medium)

| ID | Severity | Issue | Exact Root Cause & Location |
| :--- | :--- | :--- | :--- |
| **CALL-001** | **Critical** | Caller & receiver joined different LiveKit rooms on booking calls | `calls/route.ts:332` and `calls/[id]/route.ts:31` called `generateLiveKitToken(bookingId, ...)` / `generateLiveKitToken(call.bookingId \|\| call.id, ...)` while `accept/route.ts` used `call.id`. |
| **CALL-002** | **Critical** | Participant LiveKit token cross-contamination | `CallProvider.tsx` emitted receiver `livekit` token in `socket.emit("call:accept", ...)` and `BroadcastChannel`, and `server.js` forwarded `...data` to the caller (`DUPLICATE_IDENTITY`). |
| **CALL-003** | **Critical** | Immediate hang-up on transient disconnect | `LiveKitVoiceCall.tsx` called `onEndCall()` inside `ParticipantDisconnected` and `LiveKitRoom.onDisconnected`. |
| **CALL-004** | **Critical** | Intentional mute overridden on focus/resume | `LiveKitVoiceCall.tsx` re-enabled mic on `window.focus` / `App.resume` without checking intentional mute. |
| **CALL-005** | **Critical** | Stale `call:accept` forwarded for terminal calls | `backend/src/server.js` `socket.on("call:accept")` checked participant membership without checking `authorizedCall.status` (`ACCEPTED`/`CONNECTED`) or `receiver_id`. |
| **CALL-006** | **High** | Unbounded token recovery & stale async overwrite | `CallProvider.tsx` `fetchMyLiveKitToken` had no timeout, no backoff retries, no concurrent dedup, and no stale-`callId` check; `syncCallStatus` skipped recovery when `callState === "ACTIVE"`. |
| **CALL-007** | **High** | Multi-tab `DUPLICATE_IDENTITY` reconnect wars | Multiple open tabs joined the same LiveKit room with the same `userId` identity. |
| **CALL-008** | **High** | Android speaker route reset & forced volume | `BelConnectCallService.java` reset speaker to `false` on duplicate `START_CALL`, didn't restore route on `AUDIOFOCUS_GAIN`, and forced `setStreamVolume`; `BelConnectCallPlugin.java` returned `enabled` even if routing failed. |
| **CALL-009** | **High** | Abandoned calls blocked users for up to 24 hours | `calls.ts` `getActiveCallForUser()` returned `ACCEPTED`/`CONNECTED` calls up to 24h old without checking LiveKit room presence. |
| **CALL-010** | **Medium** | Call timer reset on reconnect/remount | `CallTimer.tsx` ignored `startTime` and reset to `Date.now()` on every mount. |
| **CALL-011** | **Medium** | Diagnostics didn't track consecutive byte stalls or `MediaStreamTrack.readyState` | `callDiagnostics.ts` could report `microphone_connecting` instead of `media_failed` on an ended track. |
