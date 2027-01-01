# BelConnect — Physical Device Calling Test Checklist

Run these manual checks on physical devices after rebuilding the Android APK and deploying to staging/production:

| # | Scenario | Expected Result | Status |
|---|---|---|---|
| 1 | Customer calls provider (booking) | Two-way audio, < 3s connect after accept | [ ] Pending |
| 2 | Provider calls customer (booking) | Two-way audio, < 3s connect after accept | [ ] Pending |
| 3 | Pre-booking enquiry call (`bookingId = null`) | Fresh token issued by `callId`, two-way audio | [ ] Pending |
| 4 | Android ↔ Android | Clear audio, default earpiece, speaker toggle works | [ ] Pending |
| 5 | Android ↔ iPhone PWA | Clear audio, Safari audio unlock works | [ ] Pending |
| 6 | Simultaneous speech (double-talk) | Both voices heard without echo/clipping | [ ] Pending |
| 7 | Mute + app switch / screen lock / focus | Stays muted; timer continues running | [ ] Pending |
| 8 | Speaker ↔ Earpiece ↔ Bluetooth/Wired | Audio routes accurately; UI matches actual route | [ ] Pending |
| 9 | Wi-Fi ↔ 4G/5G network switch | Shows `Reconnecting...` and recovers within 25s | [ ] Pending |
| 10 | Continuous 10-minute call | Stable audio, no memory/track leak on hang-up | [ ] Pending |
| 11 | End call from either side | Both sides clean up mic, ringtone, and foreground service | [ ] Pending |
