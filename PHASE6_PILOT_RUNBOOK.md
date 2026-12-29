# BelConnect — Phase 6 Five-Participant Usability Pilot Runbook

This runbook provides step-by-step instructions for running a supervised **5-participant usability pilot** (2 customers, 1 service provider, 1 job seeker, 1 employer) on an isolated local BelConnect environment.

## Safety & Isolation Guarantees

- **Dedicated synthetic database (`belconnect_usability_test`)**: Includes `"test"` in the database name to satisfy `tests/integration/db-guard.js`, keeps participant sessions separate from `belconnect_test` (so automated test cleanup never interferes), and is strictly isolated from production.
- **`DATABASE_URL` vs `TEST_DATABASE_URL` isolation**:
  - During **migration & seeding**, `TEST_DATABASE_URL` points to `127.0.0.1/belconnect_usability_test` while `DATABASE_URL` remains unset (or points to the `.env` remote host), satisfying `db-guard.js` Guard 2 (`testHost !== primaryHost`).
  - During **running the Next.js pilot server**, both `TEST_DATABASE_URL` and `DATABASE_URL` are set to `belconnect_usability_test` with `BELCONNECT_TEST_MODE=1` and `ALLOW_PROD_DB=0`, ensuring `frontend/src/lib/db.ts` (`resolveDatabaseUrl()`) resolves to `belconnect_usability_test` and never `belconnect_test` or production.
- **External services disabled**:
  - **SMS**: `SMS_ENABLED="false"`, `SMS_PROVIDER="dev"`, `SMS_API_KEY=""` (`DevSmsProvider` logs only).
  - **Firebase Admin**: `FIREBASE_SERVICE_ACCOUNT_KEY=""`, `GOOGLE_APPLICATION_CREDENTIALS_JSON=""`, `FIREBASE_PROJECT_ID=""`, `FIREBASE_CLIENT_EMAIL=""`, `FIREBASE_PRIVATE_KEY=""`, `GOOGLE_APPLICATION_CREDENTIALS=""`.
  - **Web Push**: `VAPID_PUBLIC_KEY=""`, `VAPID_PRIVATE_KEY=""`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY=""`, `VAPID_SUBJECT=""`.
  - **Email (SMTP)**: `SMTP_HOST=""`, `SMTP_PORT=""`, `SMTP_USER=""`, `SMTP_PASS=""`, `SMTP_FROM_EMAIL=""`.
  - **LiveKit & Signaling**: `LIVEKIT_URL=""`, `LIVEKIT_API_KEY=""`, `LIVEKIT_API_SECRET=""`, `SIGNALING_SERVER_URL="http://127.0.0.1:4001"`, `NEXT_PUBLIC_SIGNALING_URL="http://127.0.0.1:4001"`.
- **Build-time `NEXT_PUBLIC_*` note**: `frontend/.next` has production `https://belcconect-backend-ewtj.onrender.com` and `https://belcconect.vercel.app` baked into client chunks from `frontend/.env.local`. Run the pilot with `npx next dev -H 127.0.0.1 -p 3097` so the PowerShell session's local `NEXT_PUBLIC_*` overrides are used without overwriting your production `.next` build.

---

## Step 1: Securely Build the Local Database URL & Migrate `belconnect_usability_test`

Open PowerShell and run:

```powershell
cd C:\BELCONNECT\belconnectt

# 1. Securely read and URL-encode your local PostgreSQL password (never echoed or saved)
$secPass = Read-Host "Enter local PostgreSQL password for user 'postgres'" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPass)
try {
  $plainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  $encodedPass = [System.Uri]::EscapeDataString($plainPass)
} finally {
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Variable plainPass -ErrorAction SilentlyContinue
}

# 2. Create belconnect_usability_test if it does not exist yet
$env:PGPASSWORD = [System.Net.NetworkCredential]::new("", $secPass).Password
psql -U postgres -h 127.0.0.1 -p 5432 -tc "SELECT 1 FROM pg_database WHERE datname = 'belconnect_usability_test';" | Select-String -Quiet "1"
if (-not $?) {
  psql -U postgres -h 127.0.0.1 -p 5432 -c "CREATE DATABASE belconnect_usability_test;"
}
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue

# 3. Point ONLY TEST_DATABASE_URL to belconnect_usability_test for migration & seeding
#    (Keep DATABASE_URL untouched here so db-guard.js Guard 2 does not see matching hosts)
$env:TEST_DATABASE_URL = "postgres://postgres:${encodedPass}@127.0.0.1:5432/belconnect_usability_test"
$env:ALLOW_PROD_DB = "0"
$env:BELCONNECT_TEST_MODE = "1"

# 4. Run migrations against belconnect_usability_test
node scripts/run-migrations.js --target test
```

---

## Step 2: Seed Synthetic Pilot Data & Accounts

In the same PowerShell window:

```powershell
cd C:\BELCONNECT\belconnectt
node scripts/seed-usability-pilot.js
```

This seeds:
- **2 Customers**: `pilot-cust-1` (`pilot.customer1@belconnect.local`) and `pilot-cust-2` (`pilot.customer2@belconnect.local`)
- **2 Verified Service Providers**: `pilot-prov-1` (`pilot.provider1@belconnect.local`) and `pilot-prov-2` (`pilot.provider2@belconnect.local`), with weekly schedules and 4 sample services
- **1 Sample Incoming Booking**: `pilot-booking-1` (`Requested` status for tomorrow in `Asia/Kolkata`)
- **1 Job Seeker**: `pilot-seeker-1` (`pilot.seeker1@belconnect.local`)
- **1 Employer**: `pilot-emp-1` (`pilot.employer1@belconnect.local`) with business profile `Belagavi Home Care Solutions (Pilot)`, 2 active jobs (`pilot-job-1`, `pilot-job-2`), and 1 sample application (`pilot-app-1`)
- **1 Admin**: `pilot-admin-1` (`pilot.admin1@belconnect.local`)

View the generated synthetic credentials in the gitignored local file:

```powershell
Get-Content C:\BELCONNECT\belconnectt\frontend\.env.pilot.credentials.local
```

---

## Step 3: Start the Isolated Pilot Server (`http://127.0.0.1:3097`)

In the same PowerShell window (where `$env:TEST_DATABASE_URL` is already set):

```powershell
cd C:\BELCONNECT\belconnectt\frontend

# Force resolveDatabaseUrl() to belconnect_usability_test (never belconnect_test or Render)
$env:DATABASE_URL = $env:TEST_DATABASE_URL
$env:BELCONNECT_TEST_MODE = "1"
$env:ALLOW_PROD_DB = "0"

# Disable external SMS, Firebase, Web Push, Email, LiveKit, and remote Signaling
$env:SMS_ENABLED = "false"
$env:SMS_PROVIDER = "dev"
$env:SMS_API_KEY = ""
$env:VAPID_PUBLIC_KEY = ""
$env:VAPID_PRIVATE_KEY = ""
$env:NEXT_PUBLIC_VAPID_PUBLIC_KEY = ""
$env:VAPID_SUBJECT = ""
$env:FIREBASE_SERVICE_ACCOUNT_KEY = ""
$env:GOOGLE_APPLICATION_CREDENTIALS_JSON = ""
$env:FIREBASE_PROJECT_ID = ""
$env:FIREBASE_CLIENT_EMAIL = ""
$env:FIREBASE_PRIVATE_KEY = ""
$env:GOOGLE_APPLICATION_CREDENTIALS = ""
$env:SMTP_HOST = ""
$env:SMTP_PORT = ""
$env:SMTP_USER = ""
$env:SMTP_PASS = ""
$env:SMTP_FROM_EMAIL = ""
$env:LIVEKIT_URL = ""
$env:LIVEKIT_API_KEY = ""
$env:LIVEKIT_API_SECRET = ""
$env:SIGNALING_SERVER_URL = "http://127.0.0.1:4001"
$env:NEXT_PUBLIC_SIGNALING_URL = "http://127.0.0.1:4001"
$env:APP_URL = "http://127.0.0.1:3097"
$env:NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3097"
$env:NEXT_PUBLIC_SITE_URL = "http://127.0.0.1:3097"
$env:CSRF_ALLOWED_ORIGINS = "http://127.0.0.1:3097,http://localhost:3097"
$env:CSRF_ENFORCE = "1"

npx next dev --webpack -H 127.0.0.1 -p 3097
```

---

## Step 4: Run Authenticated Smoke Tests Before Inviting Participants

Open a **second** PowerShell window and verify that the live server is connected to `belconnect_usability_test`, all 4 participant roles + Admin can authenticate, Customer feedback submission works, and Admin analytics + CSV export work:

```powershell
cd C:\BELCONNECT\belconnectt

$secPass = Read-Host "Enter local PostgreSQL password for user 'postgres'" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPass)
try {
  $plainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  $encodedPass = [System.Uri]::EscapeDataString($plainPass)
} finally {
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Variable plainPass -ErrorAction SilentlyContinue
}

$env:TEST_DATABASE_URL = "postgres://postgres:${encodedPass}@127.0.0.1:5432/belconnect_usability_test"
$env:SMS_ENABLED = "false"
$env:SMS_PROVIDER = "dev"
$env:VAPID_PRIVATE_KEY = ""
$env:FIREBASE_SERVICE_ACCOUNT_KEY = ""
$env:SMTP_HOST = ""

node scripts/verify-usability-pilot.js
```

> `verify-usability-pilot.js` automatically deletes its temporary smoke-test feedback row so `/admin` starts clean for genuine participant feedback.

---

## Step 5: Conduct the 5 Supervised Pilot Sessions

Before each session:
1. Review [USER_CONSENT_AND_INSTRUCTIONS.md](./USER_CONSENT_AND_INSTRUCTIONS.md) and obtain voluntary consent.
2. Open a fresh private/incognito browser window per participant at `http://127.0.0.1:3097/`.
3. Record observations in [USABILITY_OBSERVATION_TEMPLATE.md](./USABILITY_OBSERVATION_TEMPLATE.md) without prompting the participant.

Assign the role-specific task sheets:
1. **Participant 1 (Customer 1)** — `CUSTOMER_1_EMAIL` / `CUSTOMER_1_PASSWORD`, [CUSTOMER_TEST_TASKS.md](./CUSTOMER_TEST_TASKS.md), then `http://127.0.0.1:3097/feedback`.
2. **Participant 2 (Customer 2)** — `CUSTOMER_2_EMAIL` / `CUSTOMER_2_PASSWORD`, [CUSTOMER_TEST_TASKS.md](./CUSTOMER_TEST_TASKS.md), then `/feedback`.
3. **Participant 3 (Service Provider)** — `PROVIDER_1_EMAIL` / `PROVIDER_1_PASSWORD`, [PROVIDER_TEST_TASKS.md](./PROVIDER_TEST_TASKS.md), then `/feedback`.
4. **Participant 4 (Job Seeker)** — `JOB_SEEKER_EMAIL` / `JOB_SEEKER_PASSWORD`, [JOB_SEEKER_TEST_TASKS.md](./JOB_SEEKER_TEST_TASKS.md), then `/feedback`.
5. **Participant 5 (Employer)** — `EMPLOYER_EMAIL` / `EMPLOYER_PASSWORD`, [EMPLOYER_TEST_TASKS.md](./EMPLOYER_TEST_TASKS.md), then `/feedback`.

---

## Step 6: View & Export Genuine Participant Feedback

1. Open `http://127.0.0.1:3097/admin` and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `frontend/.env.pilot.credentials.local`.
2. Open **Experience & Feedback** to inspect role breakdowns, ratings, bug reports, feature suggestions, and issue statuses.
3. Click **Export CSV** to export genuine participant responses for prioritization in [UX_IMPROVEMENT_BACKLOG.md](./UX_IMPROVEMENT_BACKLOG.md).

---

## Step 7: Shutdown

1. Press `Ctrl + C` in the `next dev` PowerShell window.
2. Close the PowerShell windows to clear all temporary session variables.
3. Re-run `node scripts/seed-usability-pilot.js` anytime to reset synthetic pilot data.
