# BelConnect — Phase 5 Local Load & Stress Test Report

**Tool**: `k6` (local execution against `http://127.0.0.1:3097`, never production)  
**Workload**: Stages ramping `10 → 25 → 50 → 100` virtual users over 23s (`/` + `/services` + `/api/health`)  
**Abort Thresholds**: `http_req_failed rate < 0.05` (`abortOnFail: true`), `http_req_duration p(95) < 2000ms`

## Results

- **Total Requests**: `4,989` (`214.86 req/s`)
- **Checks Passed**: `4,989 / 4,989` (`100.00%`)
- **HTTP Failure Rate**: `0.00%`
- **Latency**: `min=2.51ms`, `med=92.53ms`, `avg=102.41ms`, `p(90)=198.80ms`, `p(95)=213.25ms`, `max=424.55ms`
- **Data Received**: `311 MB` (`13 MB/s`)

> **Note**: These are local laptop measurements against a single Next.js server process and do not represent Render/Vercel production capacity.
