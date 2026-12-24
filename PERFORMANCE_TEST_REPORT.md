# BelConnect — Phase 3 Performance Test Report

**Test Environment**: Local production Next.js build (`next start -H 127.0.0.1 -p 3097`), Playwright Chromium (`1440x900`), identical `before` and `after` conditions.

## Before vs After Measurements

| Route | Metric | Before | After |
| --- | --- | --- | --- |
| `/` | `domContentLoadedMs` | 786 ms | 501 ms |
| `/` | `loadMs` | 817 ms | 720 ms |
| `/` | `fcpMs` | 684 ms | 552 ms |
| `/` | `lcpMs` | 684 ms | 872 ms |
| `/` | `cls` | 0.0029 | 0.0001 |
| `/services` | `imgBytes` | 309,466 B | 154,733 B |
| `/services` | `fcpMs` | 284 ms | 200 ms |
| `/services` | `cls` | 0.0001 | 0.0001 |
| `/auth` | `domContentLoadedMs` | 428 ms | 48 ms |
| `/auth` | `fcpMs` | 304 ms | 164 ms |
| `/auth` | `lcpMs` | 624 ms | 548 ms |
| `/jobs` | `domContentLoadedMs` | 1509 ms | 84 ms |
| `/jobs` | `fcpMs` | 1540 ms | 292 ms |
| `/jobs` | `lcpMs` | 1540 ms | 292 ms |
| `/jobs` | `cls` | 0.0025 | 0.0025 |
| `/help` | `domContentLoadedMs` | 212 ms | 64 ms |
| `/help` | `lcpMs` | 224 ms | 308 ms |

## Notes & Limitations

- All measurements above were captured directly by `phase3_baseline_audit.mjs` against `127.0.0.1:3097`.
- All Phase 1 PWA privacy safeguards (`sw.js` v4, no private API caching) remain intact.
- Physical Android and iPhone device testing remains pending.

### 3-Run Median Verification on `/` (`1440x900`)

- Run 1: `fcpMs=428ms`, `lcpMs=752ms`, `domContentLoadedMs=546ms`
- Run 2: `fcpMs=244ms`, `lcpMs=244ms`, `domContentLoadedMs=55ms`
- Run 3: `fcpMs=420ms`, `lcpMs=420ms`, `domContentLoadedMs=400ms`
- **Median**: `fcpMs=420ms`, `lcpMs=420ms`, `domContentLoadedMs=400ms` (confirming the single `872ms` reading was cold-run variance).

### Phase 5 Cross-Browser & Under-Load Performance Notes

- **Idle 3-Run Median on `/`**: `fcpMs=420ms`, `lcpMs=420ms`, `domContentLoadedMs=400ms`.
- **Concurrent Under-Load (`100` `k6` VUs on same local process)**: `/` `fcpMs=1572ms`, `lcpMs=2040ms`; `/services` `fcpMs=284ms`, `lcpMs=900ms`.
