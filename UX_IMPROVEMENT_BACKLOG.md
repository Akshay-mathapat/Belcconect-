# BelConnect — UX Improvement Backlog (Phase 6)

**Status**: Guided developer usability dry run completed and resolved; **awaiting independent human participant sessions (`0 / 25`)**.

> Prioritization rule: Address **usability blockers**, **recurring confusion**, and **critical accessibility issues** before cosmetic changes. Developer dry-run items are tracked separately from independent participant counts (`n / 25`).

## 1. Guided Developer Usability Dry Run Findings (Resolved Before Participant Pilot)

| Issue ID | User Role & Module | Observed Difficulty | Source | Severity | Impact | Implemented Improvement | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `UX-DEV-001` | All roles — `/feedback` | Untranslated `common.back` key rendered literally on `/feedback` | Guided Developer Dry Run | Medium | Confusing label on Back link across `en`, `hi`, `kn`, `mr` | Added `common.back` to `en.json`, `hi.json`, `kn.json`, `mr.json` and safe fallback in `feedback/page.tsx` | Resolved |
| `UX-DEV-002` | Customer, Provider, Employer — Navigation | `/feedback` was only reachable from `/help` or contextual banners | Guided Developer Dry Run | High | Participants could not easily find Feedback from dashboards | Added `Send Feedback` links in `Navigation.tsx`, `ProviderClientLayout.tsx`, `JobProviderClientLayout.tsx`, and `Footer.tsx` | Resolved |
| `UX-DEV-003` | Admin — Usability Testing Tab | `Assistance Required` was omitted and `suggestions` were hidden when `difficulties` existed (`u.difficulties \|\| u.suggestions`) | Guided Developer Dry Run | High | Admin could not review full usability evaluation data | Added `Assistance Required` column and separate `Difficulties` and `Suggestions` columns in `AdminFeedbackPanel.tsx` | Resolved |
| `UX-DEV-004` | Admin — Usability CSV Export | `/api/admin/feedback?export=csv` exported only `app_feedback`, not `usability_test_sessions` | Guided Developer Dry Run | Medium | No CSV export for usability evaluation records | Added `?export=csv` to `/api/admin/feedback/usability` (`formatUsabilityCsv`) and **Export Usability CSV** button | Resolved |
| `UX-DEV-005` | All roles — `/feedback` Auth Hydration | Direct visits to `/feedback` did not invoke `checkSession()`, showing a Sign In prompt before cookie hydration (or when opened in a separate browser/origin session) | Guided Developer Dry Run | Medium | Unexpected sign-in prompt during session hydration | Called `checkSession()` on mount in `feedback/page.tsx` and waited for `sessionChecked` before showing the sign-in prompt | Resolved |

## 2. Independent Participant Usability Backlog (`0 / 25` Sessions Completed)

| Issue ID | User Role & Module | Observed Difficulty | Frequency (`n` / 25) | Severity (`Blocker`/`High`/`Medium`/`Low`) | Impact on Task Completion | Proposed Improvement | Priority (`P0`–`P3`) | Retest Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| *TBD after pilot* | — | — | — | — | — | — | — | Pending |
