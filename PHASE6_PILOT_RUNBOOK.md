# BelConnect — Phase 6 Five-Participant Usability Pilot Runbook

This runbook provides step-by-step instructions for running a supervised **5-participant usability pilot** (2 customers, 1 service provider, 1 job seeker, 1 employer) on a completely isolated local BelConnect environment.

## Safety & Isolation Guarantees

- **Dedicated synthetic database (`belconnect_usability`)**: Keeps participant data separate from `belconnect_test` (so automated test cleanup never interrupts participant sessions) and completely isolated from production.
- **No external communications**: `SMS_ENABLED=false`, `SMS_PROVIDER=dev`, and blank VAPID/FCM keys ensure no real SMS, push notifications, or external messages are sent.
- **Production DB guard**: `ALLOW_PROD_DB=0` and `BELCONNECT_TEST_MODE=1` prevent any connection to production hosts.
- **Local-only binding**: Binds strictly to `127.0.0.1:3097` (not exposed publicly).
- **Credentials**: Synthetic pilot account passwords are generated locally into gitignored `frontend/.env.pilot.credentials.local`.

---

## Step 1: Create & Migrate the Isolated Usability Database

In PowerShell (where your local PostgreSQL 18.4 server on `127.0.0.1:5432` is running), create `belconnect_usability` if it does not already exist, then run all migrations against it:

```powershell
cd C:\BELCONNECT\belconnectt

# 1. Create the dedicated usability database (enter your local postgres password when prompted)
psql -U postgres -h 127.0.0.1 -p 5432 -c "CREATE DATABASE belconnect_usability;"

# 2. Point TEST_DATABASE_URL to belconnect_usability for migration
$env:TEST_DATABASE_URL = "postgres://postgres:<YOUR_LOCAL_PG_PASSWORD>@127.0.0.1:5432/belconnect_usability"
$env:USABILITY_DATABASE_URL = $env:TEST_DATABASE_URL
$env:ALLOW_PROD_DB = "0"

# 3. Apply migrations to belconnect_usability
node scripts/run-migrations.js --target test
```

> **Note**: Do not run this against `DATABASE_URL` or any `render.com` host.

---

## Step 2: Seed Synthetic Pilot Data & Accounts

Run the idempotent pilot seed script:

```powershell
cd C:\BELCONNECT\belconnectt
node scripts/seed-usability-pilot.js
```

This seeds:
- **2 Customers**: `pilot-cust-1` (`pilot.customer1@belconnect.local`) and `pilot-cust-2` (`pilot.customer2@belconnect.local`)
- **2 Verified Service Providers** (so customers can compare providers): `pilot-prov-1` (`pilot.provider1@belconnect.local`) and `pilot-prov-2` (`pilot.provider2@belconnect.local`), with weekly schedules and 4 sample services
- **1 Sample Incoming Booking**: `pilot-booking-1` (`Requested` status for tomorrow in `Asia/Kolkata`)
- **1 Job Seeker**: `pilot-seeker-1` (`pilot.seeker1@belconnect.local`)
- **1 Employer**: `pilot-emp-1` (`pilot.employer1@belconnect.local`) with business profile `Belagavi Home Care Solutions (Pilot)`, 2 active jobs (`pilot-job-1`, `pilot-job-2`), and 1 sample application (`pilot-app-1`)
- **1 Admin**: `pilot-admin-1` (`pilot.admin1@belconnect.local`)

### Where to find login credentials

Open the gitignored local credentials file (never commit or share outside the pilot session):

```powershell
Get-Content C:\BELCONNECT\belconnectt\frontend\.env.pilot.credentials.local
```

---

## Step 3: Start the Local Pilot Server

### Frontend (`http://127.0.0.1:3097`)

Open a PowerShell window and run:

```powershell
cd C:\BELCONNECT\belconnectt\frontend

$env:DATABASE_URL = "postgres://postgres:<YOUR_LOCAL_PG_PASSWORD>@127.0.0.1:5432/belconnect_usability"
$env:BELCONNECT_TEST_MODE = "1"
$env:ALLOW_PROD_DB = "0"
$env:SMS_ENABLED = "false"
$env:SMS_PROVIDER = "dev"
$env:NEXT_PUBLIC_VAPID_PUBLIC_KEY = ""
$env:VAPID_PUBLIC_KEY = ""
$env:VAPID_PRIVATE_KEY = ""
$env:CSRF_ALLOWED_ORIGINS = "http://127.0.0.1:3097,http://localhost:3097"
$env:CSRF_ENFORCE = "1"

npx next start -H 127.0.0.1 -p 3097
```

*(Optional)* If you also want local Socket.IO real-time signaling during calling/chat tasks, start `backend` in a second PowerShell window with `PORT=3001`, `DATABASE_URL=$env:USABILITY_DATABASE_URL`, `SMS_ENABLED=false`, and `FIREBASE_SERVICE_ACCOUNT_KEY=""`.

### Pilot Application URL

Share only locally on the supervised test device/browser:
- **Home**: `http://127.0.0.1:3097/`
- **Sign In / Register**: `http://127.0.0.1:3097/auth`
- **Services**: `http://127.0.0.1:3097/services`
- **Jobs**: `http://127.0.0.1:3097/jobs`
- **Feedback Form**: `http://127.0.0.1:3097/feedback`
- **Admin Dashboard**: `http://127.0.0.1:3097/admin`

---

## Step 4: Conduct the 5 Supervised Pilot Sessions

Before each session:
1. Review [USER_CONSENT_AND_INSTRUCTIONS.md](./USER_CONSENT_AND_INSTRUCTIONS.md) with the participant and obtain voluntary consent.
2. Remind them that all accounts, providers, bookings, and jobs are **synthetic** and no real services or SMS will be triggered.
3. Open a clean private/incognito browser window per participant so sessions do not overlap.
4. Use [USABILITY_OBSERVATION_TEMPLATE.md](./USABILITY_OBSERVATION_TEMPLATE.md) to record genuine observations, confusion points, and completion times without prompting the answer.

Assign the role-specific task sheet:
1. **Participant 1 (Customer 1)** — Sign in with `CUSTOMER_1_EMAIL` / `CUSTOMER_1_PASSWORD`, follow [CUSTOMER_TEST_TASKS.md](./CUSTOMER_TEST_TASKS.md), and submit `/feedback`.
2. **Participant 2 (Customer 2)** — Sign in with `CUSTOMER_2_EMAIL` / `CUSTOMER_2_PASSWORD` (or test registration), follow [CUSTOMER_TEST_TASKS.md](./CUSTOMER_TEST_TASKS.md), and submit `/feedback`.
3. **Participant 3 (Service Provider)** — Sign in with `PROVIDER_1_EMAIL` / `PROVIDER_1_PASSWORD`, follow [PROVIDER_TEST_TASKS.md](./PROVIDER_TEST_TASKS.md), and submit `/feedback`.
4. **Participant 4 (Job Seeker)** — Sign in with `JOB_SEEKER_EMAIL` / `JOB_SEEKER_PASSWORD`, follow [JOB_SEEKER_TEST_TASKS.md](./JOB_SEEKER_TEST_TASKS.md), and submit `/feedback`.
5. **Participant 5 (Employer)** — Sign in with `EMPLOYER_EMAIL` / `EMPLOYER_PASSWORD`, follow [EMPLOYER_TEST_TASKS.md](./EMPLOYER_TEST_TASKS.md), and submit `/feedback`.

---

## Step 5: View & Export Genuine Participant Feedback

1. Navigate to `http://127.0.0.1:3097/admin` and sign in using `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `frontend/.env.pilot.credentials.local`.
2. Open the **Experience & Feedback** tab in the Admin Dashboard.
3. Review:
   - Role breakdown (Customer, Service Provider, Job Seeker, Employer)
   - Average overall, ease-of-use, navigation, and performance ratings
   - Individual feedback entries, bug reports, and feature suggestions
   - Issue status workflow (**Open**, **In Review**, **Resolved**, **Reopened**) and internal admin notes
4. Click **Export CSV** to download genuine participant responses for analysis and prioritization in [UX_IMPROVEMENT_BACKLOG.md](./UX_IMPROVEMENT_BACKLOG.md).

---

## Step 6: Shutdown & Cleanup

1. Press `Ctrl + C` in the PowerShell window running `next start` (and the backend window if started).
2. Clear the temporary environment variables or close the PowerShell session.
3. If you want to reset synthetic data between pilot rounds, simply re-run `node scripts/seed-usability-pilot.js`.
