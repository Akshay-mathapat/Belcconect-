# BelConnect — Voice Calling Bug Fix Report

## Summary of Implemented Corrections

1. **Consistent Call-ID-Based LiveKit Rooms & Token Isolation (CALL-001, CALL-002)**
   - [calls/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/route.ts#L332) & [calls/[id]/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/route.ts#L29-L32): Replaced `bookingId` / `call.bookingId || call.id` with `ringingCallRecord.id` / `call.id` so every call uses `cityconnect-call-${callId}` consistently across initiate, accept, active polling, call lookup, and token recovery.
   - [livekitToken.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/livekitToken.ts): Added `deleteLiveKitRoom(callId)` and `isLiveKitRoomEmpty(callId)` (1500ms timeout).
   - [token/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/livekit/token/route.ts): Authorizes caller/receiver against `calls`, requires `status IN ('ACCEPTED', 'CONNECTED')` (409 otherwise), and returns `{ callId, serverUrl, participantToken, roomName, identity }`.

2. **Token Recovery & Stale Event Isolation (CALL-005, CALL-006)**
   - [server.js](file:///C:/BELCONNECT/belconnectt/backend/src/server.js#L431-L455): `socket.on("call:accept")` now rejects non-receivers, rejects terminal/unaccepted DB statuses (`status !== "ACCEPTED" && status !== "CONNECTED"`), and strips `livekit` (`livekit: _ignoredClientToken`).
   - [CallProvider.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallProvider.tsx): Added `inFlightTokenPromisesRef` deduplication, 6s `AbortController` timeout, 3-attempt backoff (`0ms`, `600ms`, `1200ms`), stale `callId` / `roomName` / `identity` rejection, and `call.id` relevance checks BEFORE clearing timeouts/audio/foreground service.

3. **Multi-Tab Ownership, Reconnect Grace, Mute & Timer (CALL-003, CALL-004, CALL-007, CALL-010, CALL-011)**
   - [callMediaOwnership.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/callMediaOwnership.ts): Added `localStorage` + `BroadcastChannel` ownership lock with 10s TTL, 3s heartbeat, and intentional `"Switch Call Here"` handover.
   - [LiveKitVoiceCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/LiveKitVoiceCall.tsx): Preserves `userMutedRef` across focus/resume/reconnect/`Retry Audio`, handles `DisconnectReason.DUPLICATE_IDENTITY`, keeps 25s peer recovery grace period, and passes stable `mediaConnectedAtMs` to [CallTimer.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallTimer.tsx).
   - [callDiagnostics.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/callDiagnostics.ts): Differentiates all 11 media states, inspects `MediaStreamTrack.readyState`, and uses consecutive-sample stall detection without flagging DTX silence or intentional mute.

4. **Stale Call Reconciliation & Android Routing (CALL-008, CALL-009)**
   - [calls.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/calls.ts): `getActiveCallForUser()` reconciles `ACCEPTED`/`CONNECTED` calls >90s old against `isLiveKitRoomEmpty()` so abandoned calls clear automatically while genuine long calls stay alive.
   - [BelConnectCallService.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java) & [BelConnectCallPlugin.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallPlugin.java): Idempotent `start()`, removed forced `setStreamVolume`, added `AUDIOFOCUS_GAIN` route restoration, and accurate `{ success, enabled }` reporting.
