# BelConnect — Rate Limiting Deployment & Migration Runbook

## 1. Environment Variables

No new mandatory paid services or environment variables are required. Optional settings:

- `TURNSTILE_ENABLED` (default: `false`): Set to `"true"` only if you want Cloudflare Turnstile challenge enforcement after >10 failed login attempts.
- `TURNSTILE_SECRET_KEY`: Required only when `TURNSTILE_ENABLED="true"`.
- `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN`: Optional Redis acceleration; when unset, PostgreSQL (`public.rate_limits`) is used automatically.

## 2. Apply Migration 043 on Isolated Local Test DB (`belconnect_test`)

Run in your PowerShell session where `TEST_DATABASE_URL` is configured:

```powershell
cd C:\BELCONNECT\belconnectt
node scripts/run-migrations.js --target test --status
node scripts/run-migrations.js --target test
node scripts/run-migrations.js --target test --status
```

## 3. Local Build Verification (Outside Agent Sandbox)

```powershell
cd C:\BELCONNECT\belconnectt\frontend
npm run build
```

## 4. Production Deployment Order (When Approved)

1. Take a `pg_dump` safety backup of production PostgreSQL.
2. Apply `043_rate_limit_hardening.sql` (additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS` — zero breaking changes for existing queries).
3. Deploy the Render backend (`backend/src/server.js`) and Vercel frontend (`main`).
