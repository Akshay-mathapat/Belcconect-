"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("../frontend/node_modules/pg");
const { validateTestDatabaseUrl } = require("../tests/integration/db-guard");

const BASE_URL = process.env.PILOT_BASE_URL || "http://127.0.0.1:3097";

function loadCredentials() {
  const credPath = path.resolve(__dirname, "..", "frontend", ".env.pilot.credentials.local");
  if (!fs.existsSync(credPath)) {
    throw new Error(
      `Missing ${credPath}. Run 'node scripts/seed-usability-pilot.js' first.`
    );
  }
  const creds = {};
  for (const line of fs.readFileSync(credPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx > 0) {
      creds[trimmed.slice(0, idx)] = trimmed.slice(idx + 1);
    }
  }
  return creds;
}

function extractCookieHeader(response) {
  const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
  const rawCookies = getSetCookie ? getSetCookie() : [];
  const pairs = rawCookies
    .map((entry) => entry.split(";")[0].trim())
    .filter(Boolean);
  return pairs.join("; ");
}

async function loginAccount(loginPath, email, password) {
  const res = await fetch(`${BASE_URL}${loginPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: BASE_URL,
    },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  assert.equal(
    res.status,
    200,
    `Login failed for ${loginPath} (${email}): HTTP ${res.status} ${JSON.stringify(body)}`
  );
  const cookie = extractCookieHeader(res);
  assert.ok(cookie.length > 0, `No session cookie returned for ${email}`);
  return { cookie, body };
}

async function main() {
  // 1. Validate isolated test DB guard
  const guard = validateTestDatabaseUrl();
  assert.ok(guard.shouldRun, guard.reason || "TEST_DATABASE_URL failed db-guard");

  const pool = new Pool({ connectionString: guard.url, ssl: false });
  let createdFeedbackId = null;
  const smokeMessage = `[SMOKE_TEST_ONLY] Pilot technical smoke check ${Date.now()}`;

  try {
    const dbCheck = await pool.query("SELECT current_database() AS db_name");
    const actualDb = dbCheck.rows[0]?.db_name;
    assert.ok(
      actualDb && actualDb.includes("usability") && actualDb.includes("test"),
      `Expected usability test DB (e.g. belconnect_usability_test), got "${actualDb}"`
    );
    console.log(`[SMOKE] Connected database verified: ${actualDb}`);

    // 2. Verify external communications are disabled in environment
    assert.notEqual(process.env.SMS_ENABLED, "true", "SMS_ENABLED must not be 'true'");
    assert.ok(!process.env.VAPID_PRIVATE_KEY, "VAPID_PRIVATE_KEY must be empty");
    assert.ok(!process.env.FIREBASE_SERVICE_ACCOUNT_KEY, "FIREBASE_SERVICE_ACCOUNT_KEY must be empty");
    assert.ok(!process.env.SMTP_HOST, "SMTP_HOST must be empty");
    console.log("[SMOKE] External SMS, VAPID Web Push, Firebase, and SMTP isolation verified.");

    const creds = loadCredentials();

    // 3. Customer 1: login, list services & bookings, submit feedback
    const cust = await loginAccount(
      "/api/auth/login",
      creds.CUSTOMER_1_EMAIL,
      creds.CUSTOMER_1_PASSWORD
    );
    const svcRes = await fetch(`${BASE_URL}/api/services`, {
      headers: { Cookie: cust.cookie },
    });
    assert.equal(svcRes.status, 200, `GET /api/services returned ${svcRes.status}`);
    const svcList = await svcRes.json();
    assert.ok(Array.isArray(svcList) && svcList.length >= 4, "GET /api/services returned fewer than 4 services");
    for (const expectedSvcId of ["pilot-svc-1", "pilot-svc-2", "pilot-svc-3", "pilot-svc-4"]) {
      assert.ok(
        svcList.some((s) => s.id === expectedSvcId),
        `Seeded service ${expectedSvcId} missing from GET /api/services (check verification_status='verified')`
      );
    }

    const acRes = await fetch(`${BASE_URL}/api/services?category=ac-repair`, {
      headers: { Cookie: cust.cookie },
    });
    assert.equal(acRes.status, 200, `GET /api/services?category=ac-repair returned ${acRes.status}`);
    const acList = await acRes.json();
    assert.ok(
      Array.isArray(acList) &&
        acList.some(
          (s) =>
            s.id === "pilot-svc-2" &&
            s.providerId === "pilot-prov-1" &&
            s.isVerified === true &&
            s.verificationStatus === "verified"
        ),
      "GET /api/services?category=ac-repair did not return verified pilot-prov-1 service pilot-svc-2"
    );

    const bkRes = await fetch(`${BASE_URL}/api/bookings`, {
      headers: { Cookie: cust.cookie },
    });
    assert.equal(bkRes.status, 200, `GET /api/bookings (customer) returned ${bkRes.status}`);
    const bkData = await bkRes.json();
    const bookingsList = Array.isArray(bkData) ? bkData : bkData.bookings || [];
    assert.ok(
      bookingsList.some((b) => b.id === "pilot-booking-1"),
      "Seeded pilot-booking-1 not visible to Customer 1 (app may be pointing at wrong DB)"
    );

    const fbRes = await fetch(`${BASE_URL}/api/feedback`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: BASE_URL,
        Cookie: cust.cookie,
      },
      body: JSON.stringify({
        category: "general",
        module: "general",
        issueType: "general",
        rating: 5,
        easeOfUseRating: 5,
        navigationRating: 5,
        performanceRating: 5,
        moduleRating: 5,
        message: smokeMessage,
      }),
    });
    const fbBody = await fbRes.json().catch(() => ({}));
    assert.ok(
      fbRes.status === 200 || fbRes.status === 201,
      `POST /api/feedback failed: HTTP ${fbRes.status} ${JSON.stringify(fbBody)}`
    );
    assert.equal(fbBody.success, true, "POST /api/feedback did not return success: true");
    createdFeedbackId = fbBody.id || fbBody.feedback?.id || null;
    assert.ok(createdFeedbackId, "POST /api/feedback did not return created feedback id");
    console.log("[SMOKE] Customer 1 login, services, bookings, and feedback submission passed.");

    // 4. Provider 1: login, check availability/schedule & bookings
    const prov = await loginAccount(
      "/api/auth/login",
      creds.PROVIDER_1_EMAIL,
      creds.PROVIDER_1_PASSWORD
    );
    const schedRes = await fetch(`${BASE_URL}/api/provider/availability`, {
      headers: { Cookie: prov.cookie },
    });
    assert.equal(schedRes.status, 200, `GET /api/provider/availability returned ${schedRes.status}`);
    const schedData = await schedRes.json();
    assert.equal(schedData.success, true, "GET /api/provider/availability did not return success: true");
    assert.equal(schedData.providerId, "pilot-prov-1", "Unexpected providerId from /api/provider/availability");
    assert.equal(schedData.isVerified, true, "Seeded pilot-prov-1 should be verified");
    assert.equal(schedData.isAvailable, true, "Seeded pilot-prov-1 should be available");
    assert.ok(Array.isArray(schedData.unavailableDates), "Expected unavailableDates array");
    assert.ok(schedData.specialHours && typeof schedData.specialHours === "object", "Expected specialHours object");

    const provBkRes = await fetch(`${BASE_URL}/api/bookings`, {
      headers: { Cookie: prov.cookie },
    });
    assert.equal(provBkRes.status, 200, `GET /api/bookings (provider) returned ${provBkRes.status}`);
    console.log("[SMOKE] Provider 1 login, availability/schedule, and bookings passed.");

    // 5. Job Seeker 1: login & check jobs
    const seeker = await loginAccount(
      "/api/auth/login",
      creds.JOB_SEEKER_EMAIL,
      creds.JOB_SEEKER_PASSWORD
    );
    const jobsRes = await fetch(`${BASE_URL}/api/jobs`, {
      headers: { Cookie: seeker.cookie },
    });
    assert.equal(jobsRes.status, 200, `GET /api/jobs (seeker) returned ${jobsRes.status}`);
    console.log("[SMOKE] Job Seeker 1 login and jobs listing passed.");

    // 6. Employer 1: login & check jobs
    const emp = await loginAccount(
      "/api/auth/login",
      creds.EMPLOYER_EMAIL,
      creds.EMPLOYER_PASSWORD
    );
    const empJobsRes = await fetch(`${BASE_URL}/api/jobs`, {
      headers: { Cookie: emp.cookie },
    });
    assert.equal(empJobsRes.status, 200, `GET /api/jobs (employer) returned ${empJobsRes.status}`);
    console.log("[SMOKE] Employer 1 login and jobs listing passed.");

    // 7. Admin: login, check feedback list, usability analytics, and CSV export
    const admin = await loginAccount(
      "/api/admin/auth/login",
      creds.ADMIN_EMAIL,
      creds.ADMIN_PASSWORD
    );
    const admFbRes = await fetch(`${BASE_URL}/api/admin/feedback`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(admFbRes.status, 200, `GET /api/admin/feedback returned ${admFbRes.status}`);
    const admFbData = await admFbRes.json();
    const fbItems = admFbData.items || admFbData.feedback || admFbData.rows || [];
    const matched = fbItems.find(
      (item) => item.id === createdFeedbackId || item.message === smokeMessage
    );
    assert.ok(matched, "Submitted smoke feedback not returned by /api/admin/feedback");

    const admUsabilityRes = await fetch(`${BASE_URL}/api/admin/feedback/usability`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(
      admUsabilityRes.status,
      200,
      `GET /api/admin/feedback/usability returned ${admUsabilityRes.status}`
    );

    const csvRes = await fetch(`${BASE_URL}/api/admin/feedback?export=csv`, {
      headers: { Cookie: admin.cookie },
    });
    assert.equal(csvRes.status, 200, `GET /api/admin/feedback?export=csv returned ${csvRes.status}`);
    const csvContentType = csvRes.headers.get("content-type") || "";
    assert.ok(
      csvContentType.includes("text/csv"),
      `Expected text/csv Content-Type from ?export=csv, got "${csvContentType}"`
    );
    const csvText = await csvRes.text();
    assert.ok(csvText.includes(smokeMessage), "CSV export missing smoke feedback row");
    console.log("[SMOKE] Admin login, feedback analytics, usability summary, and CSV export passed.");
  } finally {
    if (createdFeedbackId) {
      await pool
        .query("DELETE FROM public.app_feedback WHERE id = $1 AND message = $2", [
          createdFeedbackId,
          smokeMessage,
        ])
        .catch(() => {});
      console.log("[SMOKE] Cleaned up temporary smoke-test feedback row.");
    }
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[SMOKE] FAILED:", err && err.message ? err.message : err);
  process.exit(1);
});
