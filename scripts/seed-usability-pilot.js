"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("../frontend/node_modules/pg");
const argon2 = require("../frontend/node_modules/argon2");
const { validateTestDatabaseUrl } = require("../tests/integration/db-guard");

function assertSafeUsabilityDatabase(connectionString) {
  if (!connectionString || !connectionString.trim()) {
    throw new Error(
      "TEST_DATABASE_URL (or USABILITY_DATABASE_URL) must be set to a local isolated PostgreSQL database (recommended: belconnect_usability_test)."
    );
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("Database connection string is not a valid URL.");
  }

  const host = (parsed.hostname || "").toLowerCase();
  const dbName = (parsed.pathname || "").replace(/^\//, "").toLowerCase();

  if (host.includes("render.com") || (host !== "127.0.0.1" && host !== "localhost" && host !== "::1")) {
    throw new Error(
      `SAFETY BLOCK: Refusing to seed non-local host "${host}". Usability pilot must run only against localhost/127.0.0.1.`
    );
  }

  // Enforce the canonical integration database safety guard (requires 'test' or 'staging' in DB name and blocks DATABASE_URL collisions)
  const prevTestUrl = process.env.TEST_DATABASE_URL;
  process.env.TEST_DATABASE_URL = connectionString;
  try {
    const guard = validateTestDatabaseUrl();
    if (!guard.shouldRun) {
      throw new Error(guard.reason || "Database safety guard rejected connection string.");
    }
  } finally {
    if (prevTestUrl === undefined) {
      delete process.env.TEST_DATABASE_URL;
    } else {
      process.env.TEST_DATABASE_URL = prevTestUrl;
    }
  }

  return { host, dbName };
}

function getFutureKolkataDate(daysAhead = 1) {
  const now = new Date();
  const future = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(future);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function generatePassword(prefix) {
  return `${prefix}-${crypto.randomBytes(8).toString("hex")}!`;
}

function buildWeeklySchedule() {
  const weekday = {
    enabled: true,
    open: "09:00",
    close: "19:00",
    breaks: [{ start: "13:00", end: "14:00" }],
  };
  return {
    monday: weekday,
    tuesday: weekday,
    wednesday: weekday,
    thursday: weekday,
    friday: weekday,
    saturday: {
      enabled: true,
      open: "09:30",
      close: "17:30",
      breaks: [{ start: "13:00", end: "14:00" }],
    },
    sunday: { enabled: false, open: "09:00", close: "18:00", breaks: [] },
  };
}

async function main() {
  const dbUrl = process.env.USABILITY_DATABASE_URL || process.env.TEST_DATABASE_URL;
  const { host, dbName } = assertSafeUsabilityDatabase(dbUrl);

  const pool = new Pool({ connectionString: dbUrl });
  const client = await pool.connect();

  const credentials = {
    CUSTOMER_1_EMAIL: "pilot.customer1@belconnect.local",
    CUSTOMER_1_PASSWORD: generatePassword("PilotC1"),
    CUSTOMER_2_EMAIL: "pilot.customer2@belconnect.local",
    CUSTOMER_2_PASSWORD: generatePassword("PilotC2"),
    PROVIDER_1_EMAIL: "pilot.provider1@belconnect.local",
    PROVIDER_1_PASSWORD: generatePassword("PilotP1"),
    PROVIDER_2_EMAIL: "pilot.provider2@belconnect.local",
    PROVIDER_2_PASSWORD: generatePassword("PilotP2"),
    JOB_SEEKER_EMAIL: "pilot.seeker1@belconnect.local",
    JOB_SEEKER_PASSWORD: generatePassword("PilotJS1"),
    EMPLOYER_EMAIL: "pilot.employer1@belconnect.local",
    EMPLOYER_PASSWORD: generatePassword("PilotEmp1"),
    ADMIN_EMAIL: "pilot.admin1@belconnect.local",
    ADMIN_PASSWORD: generatePassword("PilotAdm1"),
  };

  const hashes = {
    c1: await argon2.hash(credentials.CUSTOMER_1_PASSWORD),
    c2: await argon2.hash(credentials.CUSTOMER_2_PASSWORD),
    p1: await argon2.hash(credentials.PROVIDER_1_PASSWORD),
    p2: await argon2.hash(credentials.PROVIDER_2_PASSWORD),
    js: await argon2.hash(credentials.JOB_SEEKER_PASSWORD),
    emp: await argon2.hash(credentials.EMPLOYER_PASSWORD),
    adm: await argon2.hash(credentials.ADMIN_PASSWORD),
  };

  const weeklyScheduleJson = JSON.stringify(buildWeeklySchedule());
  const bookingDate = getFutureKolkataDate(1);
  const jobDeadline = getFutureKolkataDate(21);

  try {
    await client.query("BEGIN");

    // 1. Customers (2 customers + 1 job seeker)
    const customers = [
      {
        id: "pilot-cust-1",
        email: credentials.CUSTOMER_1_EMAIL,
        name: "Asha Kulkarni (Pilot Customer 1)",
        phone: "9000000101",
        hash: hashes.c1,
      },
      {
        id: "pilot-cust-2",
        email: credentials.CUSTOMER_2_EMAIL,
        name: "Rohan Desai (Pilot Customer 2)",
        phone: "9000000102",
        hash: hashes.c2,
      },
      {
        id: "pilot-seeker-1",
        email: credentials.JOB_SEEKER_EMAIL,
        name: "Sneha Patil (Pilot Job Seeker)",
        phone: "9000000103",
        hash: hashes.js,
      },
    ];

    for (const c of customers) {
      await client.query(
        `INSERT INTO public.customers (id, email, name, phone, password_hash, account_status)
         VALUES ($1, $2, $3, $4, $5, 'active')
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           name = EXCLUDED.name,
           phone = EXCLUDED.phone,
           password_hash = EXCLUDED.password_hash,
           account_status = 'active'`,
        [c.id, c.email, c.name, c.phone, c.hash]
      );
    }

    // 2. Service Providers (2 verified providers so customers can compare)
    const providers = [
      {
        id: "pilot-prov-1",
        email: credentials.PROVIDER_1_EMAIL,
        name: "Mahesh Joshi (Pilot Electrician)",
        phone: "9000000201",
        hash: hashes.p1,
      },
      {
        id: "pilot-prov-2",
        email: credentials.PROVIDER_2_EMAIL,
        name: "Vikram Shinde (Pilot Plumber)",
        phone: "9000000202",
        hash: hashes.p2,
      },
    ];

    for (const p of providers) {
      await client.query(
        `INSERT INTO public.service_providers (
           id, email, name, phone, password_hash,
           verification_status, is_verified, is_available, account_status,
           weekly_schedule, unavailable_dates, special_hours, schedule_updated_at
         )
         VALUES ($1, $2, $3, $4, $5, 'verified', true, true, 'active', $6::jsonb, $7::text[], '{}'::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           name = EXCLUDED.name,
           phone = EXCLUDED.phone,
           password_hash = EXCLUDED.password_hash,
           verification_status = 'verified',
           is_verified = true,
           is_available = true,
           account_status = 'active',
           weekly_schedule = EXCLUDED.weekly_schedule,
           unavailable_dates = EXCLUDED.unavailable_dates,
           special_hours = '{}'::jsonb,
           schedule_updated_at = NOW()`,
        [p.id, p.email, p.name, p.phone, p.hash, weeklyScheduleJson, []]
      );
    }

    // 3. Services (canonical category IDs from frontend/src/constants/site.ts)
    const services = [
      {
        id: "pilot-svc-1",
        provider_id: "pilot-prov-1",
        name: "Home Electrical Wiring & MCB Repair",
        category: "electrical",
        description: "Switchboard repair, MCB replacement, ceiling fan and inverter installation across Belagavi.",
      },
      {
        id: "pilot-svc-2",
        provider_id: "pilot-prov-1",
        name: "Split AC General Servicing",
        category: "ac-repair",
        description: "Filter cleaning, cooling check, and drain line maintenance for split and window AC units.",
      },
      {
        id: "pilot-svc-3",
        provider_id: "pilot-prov-2",
        name: "Tap, Pipe & Bathroom Leakage Repair",
        category: "plumbing",
        description: "Leak detection, tap replacement, sink drainage clearing, and overhead tank fitting.",
      },
      {
        id: "pilot-svc-4",
        provider_id: "pilot-prov-2",
        name: "Emergency Electrical Socket & Fuse Fix",
        category: "electrical",
        description: "Quick troubleshooting for tripping circuits, short circuits, and power sockets.",
      },
    ];

    for (const s of services) {
      await client.query(
        `INSERT INTO public.services (id, provider_id, name, category, description, is_available)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (id) DO UPDATE SET
           provider_id = EXCLUDED.provider_id,
           name = EXCLUDED.name,
           category = EXCLUDED.category,
           description = EXCLUDED.description,
           is_available = true`,
        [s.id, s.provider_id, s.name, s.category, s.description]
      );
    }

    // 4. Sample incoming Requested booking for provider pilot testing
    await client.query(
      `INSERT INTO public.bookings (
         id, customer_id, provider_id, provider_name, service_name, category,
         date, time, work_description, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Requested')
       ON CONFLICT (id) DO UPDATE SET
         category = EXCLUDED.category,
         date = EXCLUDED.date,
         time = EXCLUDED.time,
         status = 'Requested',
         work_description = EXCLUDED.work_description`,
      [
        "pilot-booking-1",
        "pilot-cust-1",
        "pilot-prov-1",
        "Mahesh Joshi (Pilot Electrician)",
        "Home Electrical Wiring & MCB Repair",
        "electrical",
        bookingDate,
        "10:00",
        "Synthetic usability pilot booking: living room MCB trips when geyser is switched on.",
      ]
    );

    // 5. Employer (job_providers + business_profiles)
    await client.query(
      `INSERT INTO public.job_providers (id, email, name, phone, password_hash, account_status)
       VALUES ($1, $2, $3, $4, $5, 'active')
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         name = EXCLUDED.name,
         phone = EXCLUDED.phone,
         password_hash = EXCLUDED.password_hash,
         account_status = 'active'`,
      [
        "pilot-emp-1",
        credentials.EMPLOYER_EMAIL,
        "Kiran Naik (Pilot Employer)",
        "9000000301",
        hashes.emp,
      ]
    );

    await client.query(
      `INSERT INTO public.business_profiles (
         id, job_provider_id, company_name, industry, company_size, city,
         office_address, contact_email, contact_phone, about_company
       )
       VALUES ($1, $2, $3, $4, $5, 'Belagavi', $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         company_name = EXCLUDED.company_name,
         industry = EXCLUDED.industry,
         office_address = EXCLUDED.office_address,
         contact_email = EXCLUDED.contact_email,
         contact_phone = EXCLUDED.contact_phone,
         about_company = EXCLUDED.about_company`,
      [
        "pilot-biz-1",
        "pilot-emp-1",
        "Belagavi Home Care Solutions (Pilot)",
        "Home & Facility Services",
        "11-50",
        "Tilakwadi, Belagavi, Karnataka",
        credentials.EMPLOYER_EMAIL,
        "9000000301",
        "Synthetic local business profile for Phase 6 usability pilot testing.",
      ]
    );

    // 6. Sample Jobs
    const jobs = [
      {
        id: "pilot-job-1",
        title: "Junior Electrician Technician (Pilot)",
        category: "Technician & Trade",
        job_type: "Full-time",
        location: "Tilakwadi, Belagavi",
        salary_text: "INR 16,000 - 22,000 / month",
        description: "Synthetic pilot job listing for residential electrical maintenance and installations.",
      },
      {
        id: "pilot-job-2",
        title: "Front Desk & Booking Coordinator (Pilot)",
        category: "Operations & Support",
        job_type: "Full-time",
        location: "Shahapur, Belagavi",
        salary_text: "INR 14,000 - 18,000 / month",
        description: "Synthetic pilot job listing for managing customer service calls and schedules.",
      },
    ];

    for (const j of jobs) {
      await client.query(
        `INSERT INTO public.jobs (
           id, job_provider_id, title, category, job_type, work_mode, location,
           salary_type, salary_currency, salary_text, openings,
           experience_required, description, deadline, status
         )
         VALUES ($1, 'pilot-emp-1', $2, $3, $4, 'On-site', $5, 'Monthly', 'INR', $6, 2, '0-2 years', $7, $8, 'active')
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           category = EXCLUDED.category,
           job_type = EXCLUDED.job_type,
           location = EXCLUDED.location,
           salary_text = EXCLUDED.salary_text,
           description = EXCLUDED.description,
           deadline = EXCLUDED.deadline,
           status = 'active'`,
        [j.id, j.title, j.category, j.job_type, j.location, j.salary_text, j.description, jobDeadline]
      );
    }

    // 7. Sample Job Application (so Employer sees an applicant to review)
    await client.query(
      `INSERT INTO public.job_applications (
         id, job_id, candidate_id, candidate_name, candidate_email, candidate_phone,
         experience, location, cover_note, status
       )
       VALUES ($1, 'pilot-job-2', 'pilot-seeker-1', $2, $3, '9000000103', '1 year', 'Belagavi', $4, 'new')
       ON CONFLICT (id) DO UPDATE SET
         status = 'new',
         cover_note = EXCLUDED.cover_note`,
      [
        "pilot-app-1",
        "Sneha Patil (Pilot Job Seeker)",
        credentials.JOB_SEEKER_EMAIL,
        "Synthetic usability pilot application for coordinator role.",
      ]
    );

    // 8. Admin account
    await client.query(
      `INSERT INTO public.admins (id, email, password_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         password_hash = EXCLUDED.password_hash`,
      ["pilot-admin-1", credentials.ADMIN_EMAIL, hashes.adm]
    );

    await client.query("COMMIT");

    const credFile = path.resolve(__dirname, "..", "frontend", ".env.pilot.credentials.local");
    const lines = [
      "# Auto-generated synthetic usability pilot credentials (gitignored; local only)",
      `# Target database: ${host}/${dbName}`,
      `# Generated at: ${new Date().toISOString()}`,
      ...Object.entries(credentials).map(([k, v]) => `${k}=${v}`),
      "",
    ];
    fs.writeFileSync(credFile, lines.join("\n"), { encoding: "utf8", mode: 0o600 });

    console.log(
      `[Pilot Seed] Seeded 2 customers, 2 verified providers, 4 services, 1 booking (${bookingDate}), 1 job seeker, 1 employer + business profile, 2 jobs, 1 application, and 1 admin into ${host}/${dbName}.`
    );
    console.log(`[Pilot Seed] Credentials saved locally to gitignored file: frontend/.env.pilot.credentials.local`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[Pilot Seed] Failed:", err && err.message ? err.message : err);
  process.exit(1);
});
