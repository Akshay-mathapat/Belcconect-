# BelConnect — Voice Calling Bug Fix Report

## Implemented Fixes

1. **LiveKit Participant Token Isolation & Room Cleanup**
   - [livekitToken.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/livekitToken.ts): Changed `generateLiveKitRoomName(callId)` to `cityconnect-call-${sanitized}` (unique room per `call.id`) and added best-effort `deleteLiveKitRoom(callId)` using `RoomServiceClient`.
   - [token/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/livekit/token/route.ts): Validates `callId` (with backward-compatible `bookingId` lookup for active calls), authorizes caller/receiver against `calls`, verifies `status IN ('ACCEPTED', 'CONNECTED')`, and returns `{ callId, serverUrl, participantToken, roomName, identity }`.
   - [accept/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/accept/route.ts), [calls/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/route.ts), [active/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/active/route.ts): Standardized on `call.id` for room naming; `active/route.ts` now returns HTTP `503` on temporary DB errors.
   - [end/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/end/route.ts): Triggers non-blocking `deleteLiveKitRoom(updatedCall.id)` on call termination.
   - [server.js](file:///C:/BELCONNECT/belconnectt/backend/src/server.js): Strips any client-supplied `livekit` object in `socket.on("call:accept")` (`livekit: _ignoredClientToken`).
   - [CallProvider.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallProvider.tsx) & [ActiveCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/ActiveCall.tsx): Removed `livekit` from `socket.emit("call:accept")` and `BroadcastChannel`, enforced `identity === currentUserId`, switched `fetchMyLiveKitToken` to `callId` with `forceRefresh`, and passed `onRequestFreshToken` to `LiveKitVoiceCall`.

2. **Two-Way Audio, Reconnection & Mute Preservation**
   - [LiveKitVoiceCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/LiveKitVoiceCall.tsx):
     - Added `LIVEKIT_ROOM_OPTIONS` (`echoCancellation: true`, `noiseSuppression: true`, `autoGainControl: true`, `channelCount: 1`, `dtx: true`, `red: true`).
     - Added `PEER_RECOVERY_GRACE_MS = 25_000` on `ParticipantDisconnected` and bounded room-level reconnect recovery (`MAX_ROOM_RECOVERY_ATTEMPTS = 3`) with fresh token refresh.
     - Added `userMutedRef` + `micRecoveryInFlightRef` so focus/resume/reconnect never unmutes an intentionally muted user and overlapping mic retries cannot race.
     - Kept `<CallTimer />` mounted (`hasConnectedMediaOnce`) across intentional mute and transient reconnects.
     - Only exposes speaker toggle when `nativeCallBridge.isNative()` is true, updating UI state only when native routing returns `true`.
   - [callDiagnostics.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/callDiagnostics.ts): Added `collectCallAudioStats()` for privacy-safe WebRTC RTP/packet-loss/jitter/RTT health monitoring.

3. **Android Native Audio Routing & Service Idempotency**
   - [BelConnectCallService.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java): Made `start()` idempotent for the active `callId`, tracked `currentSpeakerEnabled` across service lifecycle, and reset it in `onDestroy()`.
   - [BelConnectCallPlugin.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallPlugin.java) & [nativeCallBridge.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/nativeCallBridge.ts): Returned `{ success: applied, enabled }` accurately.
