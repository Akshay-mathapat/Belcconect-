# BelConnect — Voice Calling Audit Report

## 1. Scope
Audited the full voice-calling stack across:
- **LiveKit & Token APIs**: [livekitToken.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/livekitToken.ts), [token/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/livekit/token/route.ts), [accept/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/accept/route.ts), [calls/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/route.ts), [active/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/active/route.ts), [end/route.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/app/api/calls/%5Bid%5D/end/route.ts).
- **Real-Time Signaling**: [server.js](file:///C:/BELCONNECT/belconnectt/backend/src/server.js) (`call:accept`, `/api/signal`).
- **Frontend Calling UI & Media**: [CallProvider.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallProvider.tsx), [ActiveCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/ActiveCall.tsx), [LiveKitVoiceCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/LiveKitVoiceCall.tsx), [CallControls.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/CallControls.tsx).
- **Android Native Audio & Foreground Service**: [BelConnectCallService.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java), [BelConnectCallPlugin.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallPlugin.java), [nativeCallBridge.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/nativeCallBridge.ts).

## 2. Critical & High-Severity Issues Discovered

| ID | Severity | Issue | Root Cause |
| :--- | :--- | :--- | :--- |
| **CALL-001** | **Critical** | Participant LiveKit token cross-contamination | `CallProvider.tsx` sent `livekit` in `socket.emit("call:accept", { call, livekit })` and `BroadcastChannel`, and `backend/src/server.js` forwarded `...data` to the caller, causing both participants to join with the same LiveKit identity (`DUPLICATE_IDENTITY` kicks & one-way/broken audio). |
| **CALL-002** | **Critical** | Room collision across calls on the same booking & broken enquiry token recovery | `accept/route.ts` and `active/route.ts` used `roomKey = call.bookingId || call.id`; `/api/livekit/token` only accepted `bookingId`, failed for pre-booking enquiry calls (`bookingId = null`), and did not verify `call.status` (`ACCEPTED`/`CONNECTED`). |
| **CALL-003** | **Critical** | Immediate hang-up on transient disconnect | `LiveKitVoiceCall.tsx` called `onEndCall()` immediately inside `ParticipantDisconnected` and `LiveKitRoom.onDisconnected`, killing calls during Wi-Fi ↔ 4G/5G switches or brief peer drops. |
| **CALL-004** | **Critical** | Intentional mute overridden on focus/resume & timer hidden on mute | `LiveKitVoiceCall.tsx` re-enabled the microphone whenever `window` focused or `App` resumed without tracking intentional user mute, and `isAudioReady` hid `<CallTimer />` when muted. |
| **CALL-005** | **High** | Missing WebRTC voice capture defaults | `<LiveKitRoom>` did not pass `audioCaptureDefaults` (`echoCancellation`, `noiseSuppression`, `autoGainControl`, `channelCount: 1`) or `publishDefaults` (`dtx`, `red`). |
| **CALL-006** | **High** | Android speaker state overwritten & fake web speaker toggle | `BelConnectCallService.start()` re-ran `setSpeakerEnabled(this, false)` on repeated starts; `BelConnectCallPlugin.setSpeakerphone` could report `enabled: true` even if `setCommunicationDevice` returned `false`; Web/PWA showed a non-functional speaker button. |
| **CALL-007** | **Medium** | Temporary DB outage during polling treated as no active call | `/api/calls/active` returned HTTP `200 { call: null }` in its `catch` block instead of `503`. |
