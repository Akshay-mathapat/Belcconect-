# BelConnect — Audio Quality & Diagnostics Report

## 1. WebRTC & LiveKit Capture Configuration
- Verified in [LiveKitVoiceCall.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/calls/LiveKitVoiceCall.tsx):
  - `audioCaptureDefaults`: `echoCancellation: true`, `noiseSuppression: true`, `autoGainControl: true`, `channelCount: 1`.
  - `publishDefaults`: `dtx: true`, `red: true`.

## 2. Real-Time Audio Health Monitoring ([callDiagnostics.ts](file:///C:/BELCONNECT/belconnectt/frontend/src/lib/callDiagnostics.ts))
- Samples every 3 seconds:
  - `outbound-rtp` (`bytesSent`, `packetsSent`), `remote-inbound-rtp` (`roundTripTime`, `fractionLost`, `jitter`), `inbound-rtp` (`bytesReceived`, `packetsReceived`, `packetsLost`, `jitter`), `transport` (`iceState`), and `MediaStreamTrack.readyState` / `enabled`.
  - Differentiates all 11 lifecycle/media states (`signaling_connected`, `connecting_room`, `waiting_for_participant`, `microphone_connecting`, `waiting_for_remote_audio`, `playback_blocked`, `connected_media_ready`, `intentionally_muted`, `weak_network`, `recovering_audio`, `media_failed`).
  - Verified with behavioral unit tests (missing mic, intentional mute, DTX silence, and ended-track consecutive stall).

## 3. Physical-Device Audio Measurements
- **Pending**: Live MOS, jitter, RTT, packet loss, and 5/15/30-minute physical-device call measurements have **not** been executed in this environment and must be recorded using [CALLING_DEVICE_TEST_CHECKLIST.md](file:///C:/BELCONNECT/belconnectt/CALLING_DEVICE_TEST_CHECKLIST.md).
