# BelConnect — Android & PWA Test Report

## Verified Automated Checks

- **PWA Endpoints (`127.0.0.1:3097`)**: `/manifest.webmanifest` (`200`), `/sw.js` (`200`), `/offline.html` (`200`).
- **PWA Unit Tests (`tests/unit/pwa.test.js`)**: All assertions passing in root unit suite (manifest fields, SW v4 sensitive-route bypass, push subscription auth, notification persistence, and location gate).
- **Capacitor Domain Investigation**: `tests/unit/hardening.test.js:1314` fails because `android/app/src/main/assets/capacitor.config.json` still points to the currently deployed `belcconect.vercel.app` domain. Per instructions, the deployed Android URL was not changed without user domain confirmation.

## Pending Physical-Device Checklist (Requires Real Android & iPhone Hardware)

- [ ] Android APK: camera, microphone, fine/coarse location, foreground/background/killed-state FCM call ring, and deep links.
- [ ] iPhone Safari PWA: Add to Home Screen, standalone launch, Web Push permission persistence across close/reopen, and location prompt.
