# BelConnect — Phase 6 Real User Experience & Usability Testing Plan

**Status**: Prepared — Ready for Pilot (Do not recruit publicly or deploy without approval)  
**Measurement Platform**: Existing first-party BelConnect `/feedback` module (`/api/feedback`, `/api/feedback/usability`, `/admin` Experience & Feedback dashboard). Zero third-party behavioral tracking (no Clarity, Hotjar, or session recording).

---

## 1. Participant Plan (25 Participants Total)

| Role Group | Pilot (Wave 1) | Main Study (Wave 2) | Total | Diversity Targets |
| --- | --- | --- | --- | --- |
| Customers | 2 | 8 | **10** | Mix of first-time & repeat smartphone users across Belagavi |
| Service Providers | 1 | 6 | **7** | Electricians, plumbers, AC technicians across varying digital comfort |
| Job Seekers | 1 | 4 | **5** | Mix of entry-level & experienced candidates on Android/mobile web |
| Employers | 1 | 2 | **3** | Local business owners / hiring managers |
| **Total** | **5** | **20** | **25** | **English, Kannada, Marathi, Hindi**; varied mobile devices |

- **Pilot Gate**: Conduct the 5-participant pilot first, fix any critical task-instruction or usability blockers, and then proceed to the remaining 20 sessions.

---

## 2. Safe Isolated Testing Environment

- **Database**: Isolated local PostgreSQL (`belconnect_test` or a dedicated local `belconnect_usability` clone with Migrations `040`–`042` applied). Never use production PostgreSQL.
- **External Communications Disabled**:
  - `SMS_ENABLED="false"`, `SMS_PROVIDER="dev"`
  - Blank `VAPID_PRIVATE_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `FCM_SERVER_KEY`
  - No real bookings, real payments, real SMS, or real provider outreach.
- **Synthetic Test Data Only**: Pre-seed synthetic `@test.local` accounts, sample services, sample bookings, sample jobs, and sample business profiles (do not expose DB credentials to participants).
- **Supervised Local Startup**:
  ```powershell
  cd C:\BELCONNECT\belconnectt
  # In a terminal with TEST_DATABASE_URL set to the isolated test DB and SMS_ENABLED=false:
  npm run build:frontend
  npm --prefix frontend run start -- -H 127.0.0.1 -p 3097
  ```
- **Separately Approved Staging**: Only publish to a password-protected staging URL if explicitly approved, using the same isolated test DB and disabled external SMS/push flags.

---

## 3. Existing Admin & Analytics Verification

Admins can inspect all collected study results in `/admin` → **Experience & Feedback** ([AdminFeedbackPanel.tsx](file:///C:/BELCONNECT/belconnectt/frontend/src/components/admin/AdminFeedbackPanel.tsx)):
- Role-wise satisfaction (`roleSatisfaction`) & module-wise satisfaction (`moduleSatisfaction`) with exact response counts (`n=`).
- Usability testing completion rate & session log (`/api/admin/feedback/usability`).
- Rating distribution, recurring difficulties, priority/severity, issue resolution status (`new`, `reviewed`, `in_progress`, `resolved`, `closed`), and formula-safe CSV export.
