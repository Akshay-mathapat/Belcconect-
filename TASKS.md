# BelConnect Audit & Remediation Tasks

- [x] Phase 1: Critical Bug Fixes & Security Hardening (`AUD-001`, `AUD-002`, `AUD-003`, `AUD-006`) — Checkpoint `9976388`
- [x] Phase 2: Complete Functional Corrections (`AUD-004`, `AUD-005`, `AUD-007`, `AUD-008`)
  - [x] `AUD-004`: Dynamic `Asia/Kolkata` provider calendar
  - [x] `AUD-005`: Server-backed provider working hours, breaks, holidays & booking validation (`041_provider_schedules.sql`)
  - [x] `AUD-007`: Account deletion completeness (`app_feedback` & `support_requests` across all roles)
  - [x] `AUD-008`: Confirmed profile saves, employer support links, and demo data cleanup
- [ ] Apply migration `041_provider_schedules.sql` on local `TEST_DATABASE_URL` (and production after approval)
- [ ] Physical Android & iPhone device verification
- [ ] Production SSL CA (`DATABASE_CA_CERT`) verification
