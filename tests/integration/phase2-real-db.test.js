/**
 * BelConnect - Phase 2 Real PostgreSQL Integration & Regression Tests
 * Covers Migration 041, Provider Schedules, Booking Schedule Enforcement,
 * Provider Calendar DB Grouping, Account Deletion Isolation/Rollback, and Profile Persistence.
 * Requires TEST_DATABASE_URL pointing to an isolated local test database (never production).
 */

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { validateTestDatabaseUrl } = require("./db-guard");

const guard = validateTestDatabaseUrl();
const rootDir = path.resolve(__dirname, "../../");
const { Pool } = require(path.join(rootDir, "frontend/node_modules/pg"));

const suite = guard.shouldRun ? describe : describe.skip;

suite("Phase 2 Real PostgreSQL Integration & Regression Tests", () => {
  if (!guard.shouldRun) {
    console.log(`[PHASE 2 INTEGRATION TESTS SKIPPED] ${guard.reason}`);
    return;
  }

  // Ensure app DB module points at the isolated test database
  process.env.DATABASE_URL = guard.url;

  const pool = new Pool({
    connectionString: guard.url,
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 10000,
  });

  const sessionModule = require(path.join(rootDir, "frontend/src/lib/session.ts"));
  const availabilityRoute = require(path.join(rootDir, "frontend/src/app/api/provider/availability/route.ts"));
  const bookingsRoute = require(path.join(rootDir, "frontend/src/app/api/bookings/route.ts"));
  const syncRoute = require(path.join(rootDir, "frontend/src/app/api/auth/sync/route.ts"));
  const accountDeletion = require(path.join(rootDir, "frontend/src/lib/accountDeletion.ts"));
  const calendarUtils = require(path.join(rootDir, "frontend/src/lib/calendarUtils.ts"));
  const providerSchedule = require(path.join(rootDir, "frontend/src/lib/providerSchedule.ts"));

  const P2_PREFIX = "p2_int_";
  const provA = `${P2_PREFIX}prov_a`;
  const provB = `${P2_PREFIX}prov_b`;
  const provLegacy = `${P2_PREFIX}prov_legacy`;
  const custA = `${P2_PREFIX}cust_a`;
  const custB = `${P2_PREFIX}cust_b`;
  const jobProvA = `${P2_PREFIX}jobprov_a`;
  const serviceA = `${P2_PREFIX}svc_a`;
  const serviceLegacy = `${P2_PREFIX}svc_legacy`;

  let provASessionToken = "";
  let provBSessionToken = "";
  let custASessionToken = "";
  let custBSessionToken = "";

  function makeAuthRequest(url, method, token, body) {
    const headers = {
      "Content-Type": "application/json",
      origin: "http://localhost:3000",
      cookie: `__Host-session=${token}`,
    };
    return new Request(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  before(async () => {
    // Idempotent pre-cleanup so repeated runs never collide with stale test rows
    await pool.query("DELETE FROM public.app_feedback WHERE user_id = ANY($1)", [[custA, custB, provA, provB]]).catch(() => {});
    await pool.query("DELETE FROM public.support_requests WHERE user_id = ANY($1)", [[custA, custB, provA, provB]]).catch(() => {});
    await pool.query("DELETE FROM public.bookings WHERE provider_id = ANY($1) OR customer_id = ANY($2)", [[provA, provB, provLegacy], [custA, custB]]).catch(() => {});
    await pool.query("DELETE FROM public.services WHERE provider_id = ANY($1)", [[provA, provB, provLegacy]]).catch(() => {});
    await pool.query("DELETE FROM public.sessions WHERE user_id = ANY($1)", [[provA, provB, provLegacy, custA, custB, jobProvA]]).catch(() => {});

    await pool.query(
      `INSERT INTO public.customers (id, email, name, phone, account_status)
       VALUES ($1, 'p2-cust-a@test.local', 'Phase2 Cust A', '+919811111101', 'active'),
              ($2, 'p2-cust-b@test.local', 'Phase2 Cust B', '+919811111102', 'active')
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         phone = EXCLUDED.phone,
         account_status = EXCLUDED.account_status`,
      [custA, custB]
    );

    await pool.query(
      `INSERT INTO public.service_providers
       (id, email, name, phone, verification_status, is_verified, is_available, account_status, weekly_schedule, unavailable_dates, special_hours)
       VALUES ($1, 'p2-prov-a@test.local', 'Phase2 Prov A', '+919822222201', 'verified', TRUE, TRUE, 'active', NULL, $4::text[], '{}'::jsonb),
              ($2, 'p2-prov-b@test.local', 'Phase2 Prov B', '+919822222202', 'verified', TRUE, TRUE, 'active', NULL, $4::text[], '{}'::jsonb),
              ($3, 'p2-prov-leg@test.local', 'Phase2 Legacy Prov', '+919822222203', 'verified', TRUE, TRUE, 'active', NULL, $4::text[], '{}'::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         verification_status = EXCLUDED.verification_status,
         is_verified = EXCLUDED.is_verified,
         is_available = EXCLUDED.is_available,
         account_status = EXCLUDED.account_status,
         weekly_schedule = NULL,
         unavailable_dates = $4::text[],
         special_hours = '{}'::jsonb`,
      [provA, provB, provLegacy, []]
    );

    await pool.query(
      `INSERT INTO public.job_providers (id, email, name, phone, account_status)
       VALUES ($1, 'p2-jobprov-a@test.local', 'Phase2 Employer A', '+919833333301', 'active')
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         phone = EXCLUDED.phone,
         account_status = EXCLUDED.account_status`,
      [jobProvA]
    );

    await pool.query(
      `INSERT INTO public.services (id, provider_id, name, category, description, is_available)
       VALUES ($1, $2, 'Fan Installation', 'Electrical', 'Ceiling fan setup', TRUE),
              ($3, $4, 'Legacy Wiring', 'Electrical', 'Wiring repair', TRUE)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         is_available = TRUE`,
      [serviceA, provA, serviceLegacy, provLegacy]
    );

    const queryRunner = (sql, params = []) => pool.query(sql, params);
    provASessionToken = (await sessionModule.createSession({ userId: provA, role: "provider", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
    provBSessionToken = (await sessionModule.createSession({ userId: provB, role: "provider", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
    custASessionToken = (await sessionModule.createSession({ userId: custA, role: "user", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
    custBSessionToken = (await sessionModule.createSession({ userId: custB, role: "user", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
  });

  after(async () => {
    await pool.query("DELETE FROM public.app_feedback WHERE user_id = ANY($1)", [[custA, custB, provA, provB]]).catch(() => {});
    await pool.query("DELETE FROM public.support_requests WHERE user_id = ANY($1)", [[custA, custB, provA, provB]]).catch(() => {});
    await pool.query("DELETE FROM public.bookings WHERE provider_id = ANY($1) OR customer_id = ANY($2)", [[provA, provB, provLegacy], [custA, custB]]).catch(() => {});
    await pool.query("DELETE FROM public.services WHERE provider_id = ANY($1)", [[provA, provB, provLegacy]]).catch(() => {});
    await pool.query("DELETE FROM public.sessions WHERE user_id = ANY($1)", [[provA, provB, provLegacy, custA, custB, jobProvA]]).catch(() => {});
    await pool.query("DELETE FROM public.business_profiles WHERE job_provider_id = $1", [jobProvA]).catch(() => {});
    await pool.query("DELETE FROM public.job_providers WHERE id = $1", [jobProvA]).catch(() => {});
    await pool.query("DELETE FROM public.service_providers WHERE id = ANY($1)", [[provA, provB, provLegacy]]).catch(() => {});
    await pool.query("DELETE FROM public.customers WHERE id = ANY($1)", [[custA, custB]]).catch(() => {});
    await pool.end();
  });

  test("1) Migration 041 columns exist on service_providers", async () => {
    const res = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'service_providers'
         AND column_name = ANY($1)`,
      [["weekly_schedule", "unavailable_dates", "special_hours", "schedule_updated_at"]]
    );
    assert.equal(res.rows.length, 4, "All 4 migration 041 schedule columns must exist");
  });

  test("2) Provider schedule CRUD persists in PostgreSQL, validates invalid inputs, and isolates providers", async () => {
    const weeklySchedule = [
      { day: "Mon", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
      { day: "Tue", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
      { day: "Wed", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
      { day: "Thu", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
      { day: "Fri", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
      { day: "Sat", active: true, start: "10:00", end: "16:00", breakStart: null, breakEnd: null },
      { day: "Sun", active: false, start: "09:00", end: "18:00", breakStart: null, breakEnd: null },
    ];

    // Save valid schedule for provA
    const putRes = await availabilityRoute.PUT(
      makeAuthRequest("http://localhost:3000/api/provider/availability", "PUT", provASessionToken, {
        isAvailable: true,
        weeklySchedule,
        unavailableDates: ["2027-02-15"],
        specialHours: {
          "2027-02-14": { date: "2027-02-14", closed: false, start: "10:00", end: "14:00" },
        },
      })
    );
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.success, true);

    // Reload via GET (simulates refresh / second device login)
    const getRes = await availabilityRoute.GET(
      makeAuthRequest("http://localhost:3000/api/provider/availability", "GET", provASessionToken)
    );
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.weeklySchedule.length, 7);
    assert.deepEqual(getBody.unavailableDates, ["2027-02-15"]);
    assert.equal(getBody.specialHours["2027-02-14"].start, "10:00");

    // Provider B's schedule must remain untouched (null)
    const getBRes = await availabilityRoute.GET(
      makeAuthRequest("http://localhost:3000/api/provider/availability", "GET", provBSessionToken)
    );
    const getBBody = await getBRes.json();
    assert.equal(getBBody.weeklySchedule, null);

    // Reject invalid break outside working hours
    const badRes = await availabilityRoute.PUT(
      makeAuthRequest("http://localhost:3000/api/provider/availability", "PUT", provASessionToken, {
        weeklySchedule: [{ day: "Mon", active: true, start: "09:00", end: "17:00", breakStart: "16:30", breakEnd: "18:00" }],
      })
    );
    assert.equal(badRes.status, 400);
  });

  test("3) Bookings enforce schedule, breaks, unavailable dates, special hours, backward compatibility, and concurrency", async () => {
    const idemKey = `p2-valid-${Date.now()}`;
    // Valid working hours on Monday 2027-02-08
    const validRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custASessionToken, {
        providerId: provA,
        serviceName: "Fan Installation",
        category: "Electrical",
        date: "2027-02-08",
        time: "10:00 AM - 11:00 AM",
        workDescription: "Install ceiling fan in living room",
        address: "Tilakwadi, Belagavi",
        idempotencyKey: idemKey,
      })
    );
    assert.equal(validRes.status, 200);
    const validBody = await validRes.json();
    assert.equal(validBody.success, true);
    assert.ok(validBody.booking?.id, "Created booking must return booking.id");

    // Idempotent replay with same key returns HTTP 200 with same booking ID (no duplicate row)
    const replayRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custASessionToken, {
        providerId: provA,
        serviceName: "Fan Installation",
        category: "Electrical",
        date: "2027-02-08",
        time: "10:00 AM - 11:00 AM",
        workDescription: "Install ceiling fan in living room",
        address: "Tilakwadi, Belagavi",
        idempotencyKey: idemKey,
      })
    );
    assert.equal(replayRes.status, 200);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.booking?.id, validBody.booking.id);

    // Break period on Monday 2027-02-08 (13:00-14:00) rejected
    const breakRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custBSessionToken, {
        providerId: provA,
        serviceName: "Fan Installation",
        category: "Electrical",
        date: "2027-02-08",
        time: "01:00 PM - 02:00 PM",
        workDescription: "Install ceiling fan during break",
        address: "Shahapur, Belagavi",
      })
    );
    assert.equal(breakRes.status, 409);

    // Outside working hours rejected
    const lateRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custBSessionToken, {
        providerId: provA,
        serviceName: "Fan Installation",
        category: "Electrical",
        date: "2027-02-08",
        time: "07:00 PM - 08:00 PM",
        workDescription: "Install ceiling fan after hours",
        address: "Shahapur, Belagavi",
      })
    );
    assert.equal(lateRes.status, 409);

    // Unavailable date 2027-02-15 rejected
    const unavailRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custBSessionToken, {
        providerId: provA,
        serviceName: "Fan Installation",
        category: "Electrical",
        date: "2027-02-15",
        time: "10:00 AM - 11:00 AM",
        workDescription: "Install ceiling fan on holiday",
        address: "Shahapur, Belagavi",
      })
    );
    assert.equal(unavailRes.status, 409);

    // Special hours on Sunday 2027-02-14 (10:00-14:00) overrides Sunday closed and accepts 11:00 AM
    const specialRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custBSessionToken, {
        providerId: provA,
        serviceName: "Fan Installation",
        category: "Electrical",
        date: "2027-02-14",
        time: "11:00 AM - 12:00 PM",
        workDescription: "Install ceiling fan on special Sunday hours",
        address: "Tilakwadi, Belagavi",
      })
    );
    assert.equal(specialRes.status, 200);

    // Backward-compatible legacy provider (weekly_schedule = NULL) remains bookable
    const legacyRes = await bookingsRoute.POST(
      makeAuthRequest("http://localhost:3000/api/bookings", "POST", custASessionToken, {
        providerId: provLegacy,
        serviceName: "Legacy Wiring",
        category: "Electrical",
        date: "2027-02-09",
        time: "10:00 AM - 11:00 AM",
        workDescription: "Repair legacy switchboard wiring",
        address: "Camp, Belagavi",
      })
    );
    assert.equal(legacyRes.status, 200);

    // Simultaneous double-booking on same slot prevented by Phase 1 lock/constraint
    const [r1, r2] = await Promise.all([
      bookingsRoute.POST(
        makeAuthRequest("http://localhost:3000/api/bookings", "POST", custASessionToken, {
          providerId: provA,
          serviceName: "Fan Installation",
          category: "Electrical",
          date: "2027-02-16",
          time: "10:00 AM - 11:00 AM",
          workDescription: "Concurrent booking test A",
          address: "Belagavi",
        })
      ),
      bookingsRoute.POST(
        makeAuthRequest("http://localhost:3000/api/bookings", "POST", custBSessionToken, {
          providerId: provA,
          serviceName: "Fan Installation",
          category: "Electrical",
          date: "2027-02-16",
          time: "10:00 AM - 11:00 AM",
          workDescription: "Concurrent booking test B",
          address: "Belagavi",
        })
      ),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    // Updating provA schedule to block 2027-02-16 must warn about existing booking without cancelling it
    const warnRes = await availabilityRoute.PUT(
      makeAuthRequest("http://localhost:3000/api/provider/availability", "PUT", provASessionToken, {
        weeklySchedule: [
          { day: "Mon", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
          { day: "Tue", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
          { day: "Wed", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
          { day: "Thu", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
          { day: "Fri", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
          { day: "Sat", active: true, start: "10:00", end: "16:00", breakStart: null, breakEnd: null },
          { day: "Sun", active: false, start: "09:00", end: "18:00", breakStart: null, breakEnd: null },
        ],
        unavailableDates: ["2027-02-15", "2027-02-16"],
      })
    );
    assert.equal(warnRes.status, 200);
    const warnBody = await warnRes.json();
    assert.ok(Array.isArray(warnBody.warnings) && warnBody.warnings.length >= 1, "Must warn about conflicting active booking");
  });

  test("4) Provider calendar queries real DB bookings scoped to provider_id (self-contained)", async () => {
    const calBookingIds = [`${P2_PREFIX}cal_1`, `${P2_PREFIX}cal_2`, `${P2_PREFIX}cal_3`];
    await pool.query("DELETE FROM public.bookings WHERE id = ANY($1)", [calBookingIds]);
    try {
      await pool.query(
        `INSERT INTO public.bookings (id, customer_id, provider_id, provider_name, service_name, category, date, time, status)
         VALUES ($1, $4, $5, 'Phase2 Prov A', 'Fan Installation', 'Electrical', '2027-03-10', '09:00 AM - 10:00 AM', 'Pending'),
                ($2, $4, $5, 'Phase2 Prov A', 'Fan Installation', 'Electrical', '2027-03-10', '11:00 AM - 12:00 PM', 'Accepted'),
                ($3, $4, $5, 'Phase2 Prov A', 'Fan Installation', 'Electrical', '2027-03-11', '02:00 PM - 03:00 PM', 'Completed')`,
        [calBookingIds[0], calBookingIds[1], calBookingIds[2], custA, provA]
      );

      const provARows = await pool.query(
        "SELECT id, date, status FROM public.bookings WHERE provider_id = $1 AND id = ANY($2)",
        [provA, calBookingIds]
      );
      assert.equal(provARows.rows.length, 3);
      const grouped = calendarUtils.groupBookingsByDate(provARows.rows);
      assert.equal(grouped["2027-03-10"].summary.total, 2);
      assert.equal(grouped["2027-03-10"].summary.pending, 1);
      assert.equal(grouped["2027-03-10"].summary.accepted, 1);
      assert.equal(grouped["2027-03-11"].summary.completed, 1);

      const provBRows = await pool.query(
        "SELECT id, date, status FROM public.bookings WHERE provider_id = $1 AND id = ANY($2)",
        [provB, calBookingIds]
      );
      assert.equal(provBRows.rows.length, 0);
    } finally {
      await pool.query("DELETE FROM public.bookings WHERE id = ANY($1)", [calBookingIds]).catch(() => {});
    }
  });

  test("5) Account deletion anonymizes bookings, deletes only target user's feedback/support, and rolls back on DB failure", async () => {
    const delUser = `${P2_PREFIX}del_user`;
    const otherUser = `${P2_PREFIX}keep_user`;
    const delBookingId = `${P2_PREFIX}bk_del`;
    const keepBookingId = `${P2_PREFIX}bk_keep`;

    await pool.query("DELETE FROM public.bookings WHERE id = ANY($1)", [[delBookingId, keepBookingId]]).catch(() => {});
    await pool.query("DELETE FROM public.app_feedback WHERE id IN ('p2-fb-del', 'p2-fb-keep')").catch(() => {});
    await pool.query("DELETE FROM public.support_requests WHERE id IN ('p2-sup-del', 'p2-sup-keep')").catch(() => {});
    await pool.query("DELETE FROM public.account_deletion_requests WHERE user_id = ANY($1)", [[delUser, otherUser]]).catch(() => {});

    await pool.query(
      `INSERT INTO public.customers (id, email, name, phone, account_status)
       VALUES ($1, 'p2-del@test.local', 'Delete Target', '+919844444401', 'active'),
              ($2, 'p2-keep@test.local', 'Keep Target', '+919844444402', 'active')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, account_status = 'active'`,
      [delUser, otherUser]
    );

    await pool.query(
      `INSERT INTO public.bookings
       (id, customer_id, provider_id, provider_name, service_name, category, date, time, status,
        destination_latitude, destination_longitude, destination_address, destination_landmark, destination_instructions,
        customer_current_latitude, customer_current_longitude)
       VALUES ($1, $3, $5, 'Phase2 Prov A', 'Fan Installation', 'Electrical', '2027-04-01', '10:00 AM - 11:00 AM', 'Completed',
               15.8497, 74.4977, '123 Private Home, Tilakwadi', 'Near Park', 'Gate code 9999', 15.8497, 74.4977),
              ($2, $4, $5, 'Phase2 Prov A', 'Fan Installation', 'Electrical', '2027-04-02', '10:00 AM - 11:00 AM', 'Completed',
               15.8500, 74.5000, '456 Other Home, Shahapur', 'Near Temple', 'Call on arrival', 15.8500, 74.5000)`,
      [delBookingId, keepBookingId, delUser, otherUser, provA]
    );

    await pool.query(
      `INSERT INTO public.app_feedback (id, user_id, user_role, rating, category, message, created_at)
       VALUES ('p2-fb-del', $1, 'user', 5, 'general', 'Delete me', NOW()),
              ('p2-fb-keep', $2, 'user', 5, 'general', 'Keep me', NOW())`,
      [delUser, otherUser]
    );

    await pool.query(
      `INSERT INTO public.support_requests (id, user_id, user_role, subject, message, status, created_at)
       VALUES ('p2-sup-del', $1, 'user', 'Help', 'Delete ticket', 'open', NOW()),
              ('p2-sup-keep', $2, 'user', 'Help', 'Keep ticket', 'open', NOW())`,
      [delUser, otherUser]
    );

    // Real DB transaction for delUser with proper ROLLBACK on error
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await accountDeletion.performAccountDeletionTx(client, delUser, "customer", "p2-del@test.local", "+919844444401", "Test");
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const fbAfter = await pool.query("SELECT id FROM public.app_feedback WHERE id IN ('p2-fb-del', 'p2-fb-keep')");
    assert.deepEqual(fbAfter.rows.map((r) => r.id), ["p2-fb-keep"]);

    const supAfter = await pool.query("SELECT id FROM public.support_requests WHERE id IN ('p2-sup-del', 'p2-sup-keep')");
    assert.deepEqual(supAfter.rows.map((r) => r.id), ["p2-sup-keep"]);

    const delBookingAfter = await pool.query(
      "SELECT customer_id, destination_address, destination_latitude, destination_landmark, customer_current_latitude FROM public.bookings WHERE id = $1",
      [delBookingId]
    );
    assert.equal(delBookingAfter.rows[0].customer_id, "deleted_customer");
    assert.equal(delBookingAfter.rows[0].destination_address, "Redacted");
    assert.equal(delBookingAfter.rows[0].destination_latitude, null);
    assert.equal(delBookingAfter.rows[0].destination_landmark, null);
    assert.equal(delBookingAfter.rows[0].customer_current_latitude, null);

    const keepBookingAfter = await pool.query("SELECT customer_id, destination_address FROM public.bookings WHERE id = $1", [keepBookingId]);
    assert.equal(keepBookingAfter.rows[0].customer_id, otherUser);
    assert.equal(keepBookingAfter.rows[0].destination_address, "456 Other Home, Shahapur");

    // Rollback test on simulated non-42P01 DB failure
    const clientFail = await pool.connect();
    let threw = false;
    try {
      await clientFail.query("BEGIN");
      const wrappedClient = {
        query: (sql, params) => {
          if (typeof sql === "string" && sql.includes("DELETE FROM public.app_feedback")) {
            const err = new Error("Simulated permission failure");
            err.code = "42501";
            throw err;
          }
          return clientFail.query(sql, params);
        },
      };
      await accountDeletion.performAccountDeletionTx(wrappedClient, otherUser, "customer", "p2-keep@test.local", "+919844444402", "Rollback test");
      await clientFail.query("COMMIT");
    } catch {
      threw = true;
      await clientFail.query("ROLLBACK").catch(() => {});
    } finally {
      clientFail.release();
    }
    assert.equal(threw, true, "Non-42P01 error must abort deletion and roll back");

    const stillExists = await pool.query("SELECT id FROM public.customers WHERE id = $1", [otherUser]);
    assert.equal(stillExists.rows.length, 1);

    // Cleanup remaining test rows
    await pool.query("DELETE FROM public.bookings WHERE id = ANY($1)", [[delBookingId, keepBookingId]]).catch(() => {});
    await pool.query("DELETE FROM public.app_feedback WHERE id = 'p2-fb-keep'").catch(() => {});
    await pool.query("DELETE FROM public.support_requests WHERE id = 'p2-sup-keep'").catch(() => {});
    await pool.query("DELETE FROM public.account_deletion_requests WHERE user_id = $1", [delUser]).catch(() => {});
    await pool.query("DELETE FROM public.customers WHERE id = $1", [otherUser]).catch(() => {});
  });

  test("6) Customer and provider profile updates persist in PostgreSQL and reject invalid input", async () => {
    const okRes = await syncRoute.POST(
      makeAuthRequest("http://localhost:3000/api/auth/sync", "POST", custASessionToken, {
        name: "Updated Phase2 Customer",
        phone: "9811111199",
      })
    );
    assert.equal(okRes.status, 200);

    const dbCust = await pool.query("SELECT name, phone FROM public.customers WHERE id = $1", [custA]);
    assert.equal(dbCust.rows[0].name, "Updated Phase2 Customer");
    assert.equal(dbCust.rows[0].phone, "+919811111199");

    // Invalid short name rejected (400) and DB remains unchanged
    const badRes = await syncRoute.POST(
      makeAuthRequest("http://localhost:3000/api/auth/sync", "POST", custASessionToken, {
        name: "A",
      })
    );
    assert.equal(badRes.status, 400);
    const dbCustAfter = await pool.query("SELECT name FROM public.customers WHERE id = $1", [custA]);
    assert.equal(dbCustAfter.rows[0].name, "Updated Phase2 Customer");
  });
});
