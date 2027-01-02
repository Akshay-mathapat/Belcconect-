# BelConnect — Android & iOS PWA Calling Report

## 1. Android (Capacitor)
- **Audio Routing & Focus**: [BelConnectCallService.java](file:///C:/BELCONNECT/belconnectt/android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java) uses `MODE_IN_COMMUNICATION`, `USAGE_VOICE_COMMUNICATION`, Android 12+ `setCommunicationDevice()`, idempotent `start()` per `callId`, `AUDIOFOCUS_GAIN` route restoration, and no forced `setStreamVolume`.
- **Gradle Debug Build**: **Passed** (`BUILD SUCCESSFUL in 48s`) -> [app-debug.apk](file:///C:/BELCONNECT/belconnectt/android/app/build/outputs/apk/debug/app-debug.apk).
- **APK Rebuild Required**: **Yes** — native Java changes require distributing the newly built APK before physical-device testing.

## 2. iPhone PWA (Safari / Home Screen Web App)
- **Platform Capabilities & Limits**: Uses Web Push notifications and Safari WebRTC audio with explicit user-gesture playback unlock (`RoomAudioRenderer` + `"Tap to enable call audio"` banner). Does **not** claim native CallKit or unrestricted background microphone keep-alive.
- **Physical Device Verification**: **Pending** manual execution on physical Android and iOS devices.
