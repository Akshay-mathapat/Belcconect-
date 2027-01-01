# BelConnect — Android & iOS PWA Calling Report

## 1. Android (Capacitor)
- **Audio Routing**: `BelConnectCallService` uses `MODE_IN_COMMUNICATION`, `USAGE_VOICE_COMMUNICATION` audio focus, and Android 12+ `setCommunicationDevice()` (defaulting to earpiece or connected wired/Bluetooth headset, with speaker toggle).
- **Fixed Bugs**:
  - `BelConnectCallService.start()` is now idempotent for the active `callId` so repeated starts no longer reset `currentSpeakerEnabled` back to earpiece.
  - `BelConnectCallPlugin.setSpeakerphone` returns `{ success, enabled }` reflecting actual OS routing status.
- **APK Rebuild Required**: **Yes** — native Java files (`BelConnectCallService.java`, `BelConnectCallPlugin.java`) were modified, so a new Android APK build is required before physical-device testing.

## 2. iPhone PWA (Safari / Home Screen Web App)
- **Platform Reality**: iOS Safari/PWA requires a user gesture to unlock WebRTC audio playback (`RoomAudioRenderer` + `canPlayAudio` banner `"Tap to enable call audio"`), and iOS does not allow web apps to keep background VoIP sockets alive indefinitely when suspended.
- **Supported Improvements**:
  - Honest UI: Web/PWA no longer displays a fake speaker/earpiece toggle button.
  - Fresh `callId`-scoped LiveKit token recovery (`POST /api/livekit/token`) when returning to the PWA from a push notification or lock screen.
- **Physical Device Verification**: Pending manual testing on physical Android and iOS devices.
