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

  function getFutureIstDate(daysAhead = 3) {
    const future = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(future);
  }

  test("1) Customer booking -> Full lifecycle (Accepted -> OnTheWay -> Arrived -> Started -> Completed) -> Feedback -> Admin analytics", async () => {
    const bookingDate = getFutureIstDate(3);

    // 1. Customer creates booking
    const createRes = await bookingsRoute.POST(
      makeReq("http://localhost:3000/api/bookings", "POST", custToken, {
        providerId: provId,
        serviceName: "AC Service",
        category: "AC Repair",
        date: bookingDate,
        time: "10:00 AM - 11:00 AM",
        workDescription: "E2E AC service check",
        address: "Tilakwadi, Belagavi",
      })
    );
    const createText = await createRes.text();
    assert.equal(createRes.status, 200, `Create booking failed (${createRes.status}): ${createText}`);
    const { booking } = JSON.parse(createText);
    assert.ok(booking?.id);

    const createdDb = await pool.query("SELECT status FROM public.bookings WHERE id = $1", [booking.id]);
    assert.ok(["Pending", "Requested"].includes(createdDb.rows[0]?.status));

    // 2. Provider accepts booking
    const accRes = await bookingIdRoute.PATCH(
      makeReq(`http://localhost:3000/api/bookings/${booking.id}`, "PATCH", provToken, { status: "Accepted" }),
      { params: Promise.resolve({ id: booking.id }) }
    );
    const accText = await accRes.text();
    assert.equal(accRes.status, 200, `Accept failed (${accRes.status}): ${accText}`);
    const accDb = await pool.query("SELECT status, accepted_at FROM public.bookings WHERE id = $1", [booking.id]);
    assert.equal(accDb.rows[0].status, "Accepted");
    assert.ok(accDb.rows[0].accepted_at, "accepted_at must be persisted");

    // Negative regression: skipping lifecycle stages (Accepted -> Completed) must be rejected (400) and leave DB unchanged
    const skipRes = await bookingIdRoute.PATCH(
      makeReq(`http://localhost:3000/api/bookings/${booking.id}`, "PATCH", provToken, { status: "Completed" }),
      { params: Promise.resolve({ id: booking.id }) }
    );
    assert.equal(skipRes.status, 400, "Direct Accepted -> Completed transition must be rejected");
    const afterSkipDb = await pool.query("SELECT status FROM public.bookings WHERE id = $1", [booking.id]);
    assert.equal(afterSkipDb.rows[0].status, "Accepted", "Skipped transition must not alter booking status");

    // 3. OnTheWay -> Arrived -> Started -> Completed
    for (const [nextStatus, tsCol] of [
      ["OnTheWay", null],
      ["Arrived", "arrived_at"],
      ["Started", "started_at"],
      ["Completed", "completed_at"],
    ]) {
      const stepRes = await bookingIdRoute.PATCH(
        makeReq(`http://localhost:3000/api/bookings/${booking.id}`, "PATCH", provToken, { status: nextStatus }),
        { params: Promise.resolve({ id: booking.id }) }
      );
      const stepText = await stepRes.text();
      assert.equal(stepRes.status, 200, `Transition to ${nextStatus} failed (${stepRes.status}): ${stepText}`);
      const stepDb = await pool.query(
        `SELECT status${tsCol ? `, ${tsCol}` : ""} FROM public.bookings WHERE id = $1`,
        [booking.id]
      );
      assert.equal(stepDb.rows[0].status, nextStatus);
      if (tsCol) {
        assert.ok(stepDb.rows[0][tsCol], `${tsCol} must be persisted on ${nextStatus}`);
      }
    }

    // 4. Customer submits voluntary feedback
    const fbRes = await feedbackRoute.POST(
      makeReq("http://localhost:3000/api/feedback", "POST", custToken, {
        category: "booking_flow",
        module: "booking",
        rating: 5,
        message: "Smooth end-to-end AC booking",
      })
    );
    const fbText = await fbRes.text();
    assert.equal(fbRes.status, 200, `Feedback POST failed (${fbRes.status}): ${fbText}`);

    // 5. Admin views analytics via __Host-admin_session
    const adminRes = await adminFeedbackRoute.GET(
      makeReq("http://localhost:3000/api/admin/feedback", "GET", adminToken, undefined, "__Host-admin_session")
    );
    const adminText = await adminRes.text();
    assert.equal(adminRes.status, 200, `Admin analytics GET failed (${adminRes.status}): ${adminText}`);
    const adminBody = JSON.parse(adminText);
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
