# BelConnect — Physical Device Calling Test Checklist

**Status**: **Pending** physical-device execution (do not mark production-ready until verified on real devices).

Test all 6 platform pairs:
- Android app ↔ Android app
- Android app ↔ iPhone PWA
- iPhone PWA ↔ Android app
- Website ↔ Android app
- Android app ↔ Website
- Website ↔ Website

| # | Scenario | Expected Result | Observed Metrics (Latency / Loss / Jitter) | Status |
|---|---|---|---|---|
| 1 | Incoming notification & accept | Rings, opens/answers cleanly, same `cityconnect-call-<id>` room | — | [ ] Pending |
| 2 | Two-way audio & double-talk | Both sides hear clearly, no one-way audio or echo | — | [ ] Pending |
| 3 | Pre-booking enquiry call | Connects cleanly without `bookingId` | — | [ ] Pending |
| 4 | Mute & unmute + focus/resume | Stays muted across app switch/lock; `CallTimer` continues | — | [ ] Pending |
| 5 | Speaker / earpiece / BT / wired | Accurate native Android routing; no fake toggle on Web/PWA | — | [ ] Pending |
| 6 | Wi-Fi ↔ 4G/5G switch | Shows `Reconnecting...`, recovers within 25s | — | [ ] Pending |
| 7 | Multiple tabs | Secondary tab shows `"Call Active in Another Tab"` + handover works | — | [ ] Pending |
| 8 | 5m / 15m / 30m continuous calls | Stable audio, no track/memory leak on hang-up | — | [ ] Pending |
| 9 | Hang-up & immediate redial | Clean teardown and new room for redial | — | [ ] Pending |
