# BelConnect — Phase 5 Comprehensive QA & Test Plan

**Target Repository**: `C:\BELCONNECT\belconnectt`  
**Isolated Test Database**: `belconnect_test` (PostgreSQL 18.4, Migrations 040–042 applied, 031 held)

## 1. Role-Wise & Route-Wise Coverage Matrix

| Role / Surface | Covered Routes | Verification Methods |
| --- | --- | --- |
| Public / Discovery | `/`, `/services`, `/services/[category]`, `/jobs`, `/help`, `/support`, `/feedback`, `/about`, `/privacy`, `/terms` | Playwright (Chromium/Firefox/WebKit), 8 widths (`320`–`1440`), k6 load, a11y |
| Customer | `/auth`, `/book`, `/bookings`, `/bookings/[id]`, `/account`, `/delete-account`, `/feedback` | Unit tests, PostgreSQL integration (`phase1-booking-concurrency`, `phase2-real-db`, `phase4-feedback-db`), Playwright |
| Service Provider | `/provider`, `/provider/services`, `/provider/availability`, `/provider/calendar`, `/provider/bookings`, `/provider/messages`, `/provider/profile`, `/provider/reviews` | Unit tests (`phase2-audit-fixes`), PostgreSQL integration (`phase2-real-db`), Playwright |
| Job Seeker & Employer | `/jobs`, `/jobs/[id]`, `/jobs/applications`, `/jobprovider/*` | Unit tests, Playwright responsive & a11y |
| Administrator | `/admin`, `/api/admin/*` | PostgreSQL integration (`phase2-auth`, `phase4-feedback-db`), CSRF/route-separation audits |
| PWA & Android | `/manifest.webmanifest`, `/sw.js`, `/offline.html`, `android/` | Unit tests (`pwa.test.js`, `hardening.test.js`), manual device checklist |
