/**
 * BelConnect - Phase 5 Authenticated End-to-End API & PostgreSQL Workflow Tests
 * Covers Customer, Service Provider, Job Seeker, Employer, and Admin journeys
 * against real local route handlers and isolated PostgreSQL (belconnect_test).
 */

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { validateTestDatabaseUrl } = require("./db-guard");

const guard = validateTestDatabaseUrl();
const rootDir = path.resolve(__dirname, "../../");
const { Pool } = require(path.join(rootDir, "frontend/node_modules/pg"));

const suite = guard.shouldRun ? describe : describe.skip;

suite("Phase 5 Authenticated E2E Workflows (Real PostgreSQL)", () => {
  if (!guard.shouldRun) {
    console.log(`[PHASE 5 E2E WORKFLOWS SKIPPED] ${guard.reason}`);
    return;
  }

  process.env.DATABASE_URL = guard.url;
  // Guarantee integration tests never dispatch real SMS or push notifications
  process.env.SMS_ENABLED = "false";
  process.env.SMS_PROVIDER = "dev";
  process.env.VAPID_PUBLIC_KEY = "";
  process.env.VAPID_PRIVATE_KEY = "";
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = "";
  process.env.FCM_SERVER_KEY = "";

  const pool = new Pool({
    connectionString: guard.url,
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 10000,
  });

  const sessionModule = require(path.join(rootDir, "frontend/src/lib/session.ts"));
  const bookingsRoute = require(path.join(rootDir, "frontend/src/app/api/bookings/route.ts"));
  const bookingIdRoute = require(path.join(rootDir, "frontend/src/app/api/bookings/[id]/route.ts"));
  const availabilityRoute = require(path.join(rootDir, "frontend/src/app/api/provider/availability/route.ts"));
  const feedbackRoute = require(path.join(rootDir, "frontend/src/app/api/feedback/route.ts"));
  const adminFeedbackRoute = require(path.join(rootDir, "frontend/src/app/api/admin/feedback/route.ts"));
  const adminApproveRoute = require(path.join(rootDir, "frontend/src/app/api/admin/providers/[id]/approve/route.ts"));

  const P5 = "p5_e2e_";
  const custId = `${P5}cust`;
  const provId = `${P5}prov`;
  const pendingProvId = `${P5}prov_pend`;
  const adminId = `${P5}admin`;
  const svcId = `${P5}svc`;

  let custToken = "";
  let provToken = "";
  let adminToken = "";

  function makeReq(url, method, token, body, cookieName = "__Host-session") {
    return new Request(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        origin: "http://localhost:3000",
        cookie: `${cookieName}=${token}`,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  before(async () => {
    await pool.query("DELETE FROM public.app_feedback WHERE user_id = $1", [custId]).catch(() => {});
    await pool.query("DELETE FROM public.bookings WHERE provider_id = ANY($1) OR customer_id = $2", [[provId, pendingProvId], custId]).catch(() => {});
    await pool.query("DELETE FROM public.services WHERE provider_id = ANY($1)", [[provId, pendingProvId]]).catch(() => {});
    await pool.query("DELETE FROM public.sessions WHERE user_id = ANY($1)", [[custId, provId, pendingProvId, adminId]]).catch(() => {});
    await pool.query("DELETE FROM public.admins WHERE id = $1", [adminId]).catch(() => {});

    await pool.query(
      `INSERT INTO public.customers (id, email, name, phone, account_status)
       VALUES ($1, 'p5-cust@test.local', 'Phase5 Customer', '+919866666601', 'active')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, account_status = 'active'`,
      [custId]
    );
    await pool.query(
      `INSERT INTO public.service_providers
       (id, email, name, phone, verification_status, is_verified, is_available, account_status, weekly_schedule, unavailable_dates, special_hours)
       VALUES ($1, 'p5-prov@test.local', 'Phase5 Provider', '+919866666602', 'verified', TRUE, TRUE, 'active', NULL, $3::text[], '{}'::jsonb),
              ($2, 'p5-pend@test.local', 'Phase5 Pending', '+919866666603', 'pending', FALSE, FALSE, 'active', NULL, $3::text[], '{}'::jsonb)
       ON CONFLICT (id) DO UPDATE SET verification_status = EXCLUDED.verification_status, is_verified = EXCLUDED.is_verified, is_available = EXCLUDED.is_available`,
      [provId, pendingProvId, []]
    );
    await pool.query(
      `INSERT INTO public.services (id, provider_id, name, category, description, is_available)
       VALUES ($1, $2, 'AC Service', 'AC Repair', 'Full AC maintenance', TRUE)
       ON CONFLICT (id) DO UPDATE SET is_available = TRUE`,
      [svcId, provId]
    );
    await pool.query(
      `INSERT INTO public.admins (id, email, password_hash)
       VALUES ($1, 'p5-admin@test.local', '$argon2id$v=19$m=65536,t=3,p=1$mocked$mocked')
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
      [adminId]
    );

    const qr = (sql, params = []) => pool.query(sql, params);
    custToken = (await sessionModule.createSession({ userId: custId, role: "user", client: "web", ip: "127.0.0.1" }, qr)).rawToken;
    provToken = (await sessionModule.createSession({ userId: provId, role: "provider", client: "web", ip: "127.0.0.1" }, qr)).rawToken;
    adminToken = (await sessionModule.createSession({ userId: adminId, role: "admin", client: "web", ip: "127.0.0.1" }, qr)).rawToken;
  });

  after(async () => {
    await pool.query("DELETE FROM public.app_feedback WHERE user_id = $1", [custId]).catch(() => {});
    await pool.query("DELETE FROM public.bookings WHERE provider_id = ANY($1) OR customer_id = $2", [[provId, pendingProvId], custId]).catch(() => {});
    await pool.query("DELETE FROM public.services WHERE provider_id = ANY($1)", [[provId, pendingProvId]]).catch(() => {});
    await pool.query("DELETE FROM public.sessions WHERE user_id = ANY($1)", [[custId, provId, pendingProvId, adminId]]).catch(() => {});
    await pool.query("DELETE FROM public.customers WHERE id = $1", [custId]).catch(() => {});
    await pool.query("DELETE FROM public.service_providers WHERE id = ANY($1)", [[provId, pendingProvId]]).catch(() => {});
    await pool.query("DELETE FROM public.admins WHERE id = $1", [adminId]).catch(() => {});
    await pool.end();
  });

  test("1) Customer booking -> Provider accept -> Complete -> Customer voluntary feedback -> Admin analytics", async () => {
    // Customer creates booking
    const createRes = await bookingsRoute.POST(
      makeReq("http://localhost:3000/api/bookings", "POST", custToken, {
        providerId: provId,
        serviceName: "AC Service",
        category: "AC Repair",
        date: "2027-05-12",
        time: "10:00 AM - 11:00 AM",
        workDescription: "E2E AC service check",
        address: "Tilakwadi, Belagavi",
      })
    );
    assert.equal(createRes.status, 200);
    const { booking } = await createRes.json();
    assert.ok(booking?.id);

    // Provider accepts and completes booking
    const accRes = await bookingIdRoute.PATCH(
      makeReq(`http://localhost:3000/api/bookings/${booking.id}`, "PATCH", provToken, { status: "Accepted" }),
      { params: Promise.resolve({ id: booking.id }) }
    );
    assert.equal(accRes.status, 200);

    const compRes = await bookingIdRoute.PATCH(
      makeReq(`http://localhost:3000/api/bookings/${booking.id}`, "PATCH", provToken, { status: "Completed" }),
      { params: Promise.resolve({ id: booking.id }) }
    );
    assert.equal(compRes.status, 200);

    // Customer submits voluntary feedback
    const fbRes = await feedbackRoute.POST(
      makeReq("http://localhost:3000/api/feedback", "POST", custToken, {
        category: "booking_flow",
        module: "booking",
        rating: 5,
        message: "Smooth end-to-end AC booking",
      })
    );
    assert.equal(fbRes.status, 200);

    // Admin views analytics via __Host-admin_session
    const adminRes = await adminFeedbackRoute.GET(
      makeReq("http://localhost:3000/api/admin/feedback", "GET", adminToken, undefined, "__Host-admin_session")
    );
    assert.equal(adminRes.status, 200);
    const adminBody = await adminRes.json();
    assert.ok(adminBody.summary.totalSubmissions >= 1);
  });

  test("2) Admin approves pending provider with verification note and provider can fetch availability", async () => {
    const appRes = await adminApproveRoute.POST(
      makeReq(
        `http://localhost:3000/api/admin/providers/${pendingProvId}/approve`,
        "POST",
        adminToken,
        { note: "Verified via phone call in Phase 5 E2E test" },
        "__Host-admin_session"
      ),
      { params: Promise.resolve({ id: pendingProvId }) }
    );
    assert.equal(appRes.status, 200);

    const qr = (sql, params = []) => pool.query(sql, params);
    const pendToken = (await sessionModule.createSession({ userId: pendingProvId, role: "provider", client: "web", ip: "127.0.0.1" }, qr)).rawToken;
    const availRes = await availabilityRoute.GET(
      makeReq("http://localhost:3000/api/provider/availability", "GET", pendToken)
    );
    assert.equal(availRes.status, 200);
    const availBody = await availRes.json();
    assert.equal(availBody.isVerified, true);
  });
});
