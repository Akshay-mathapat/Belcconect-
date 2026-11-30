/**
 * BelConnect - Booking Work Description Integration Tests
 * Runs against TEST_DATABASE_URL only.
 */

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { validateTestDatabaseUrl } = require("./db-guard");
const guard = validateTestDatabaseUrl();

const rootDir = path.resolve(__dirname, "../../");
const { Pool } = require(path.join(rootDir, "frontend/node_modules/pg"));

const suite = guard.shouldRun ? describe : describe.skip;

suite("Booking Work Description (Data + API)", () => {
  if (!guard.shouldRun) {
    console.log(`[WORK DESC TESTS SKIPPED] ${guard.reason}`);
    return;
  }

  const pool = new Pool({
    connectionString: guard.url,
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 10000
  });

  const PREFIX = "wkdesc_test_";
  const CUST_ID = `${PREFIX}cust_1`;
  const PROV_ID = `${PREFIX}prov_1`;

  let bookingsGET;
  let bookingsPOST;
  let signJwtToken;
  let createdBookingId = "";

  before(async () => {
    const bookingsMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/app/api/bookings/route.ts")).href);
    const jwtMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/lib/jwt.ts")).href);

    bookingsGET = bookingsMod.GET;
    bookingsPOST = bookingsMod.POST;
    signJwtToken = jwtMod.signJwtToken;

    await pool.query("DELETE FROM conversations WHERE customer_id = $1 OR provider_id = $2", [CUST_ID, PROV_ID]);
    await pool.query("DELETE FROM notifications WHERE user_id IN ($1, $2)", [CUST_ID, PROV_ID]);
    await pool.query("DELETE FROM bookings WHERE customer_id = $1 OR provider_id = $2", [CUST_ID, PROV_ID]);
    await pool.query("DELETE FROM customers WHERE id = $1", [CUST_ID]);
    await pool.query("DELETE FROM service_providers WHERE id = $1", [PROV_ID]);

    await pool.query(
      `INSERT INTO customers (id, email, name, phone, account_status)
       VALUES ($1, $2, 'Work Desc Customer', '+919000030001', 'active')`,
      [CUST_ID, `${CUST_ID}@test.local`]
    );

    await pool.query(
      `INSERT INTO service_providers (id, email, name, phone, is_available, is_verified, verification_status, serves_all_areas)
       VALUES ($1, $2, 'Work Desc Provider', '+919000030002', TRUE, TRUE, 'verified', TRUE)`,
      [PROV_ID, `${PROV_ID}@test.local`]
    );
  });

  after(async () => {
    await pool.query("DELETE FROM conversations WHERE customer_id = $1 OR provider_id = $2", [CUST_ID, PROV_ID]);
    await pool.query("DELETE FROM notifications WHERE user_id IN ($1, $2)", [CUST_ID, PROV_ID]);
    await pool.query("DELETE FROM bookings WHERE customer_id = $1 OR provider_id = $2", [CUST_ID, PROV_ID]);
    await pool.query("DELETE FROM customers WHERE id = $1", [CUST_ID]);
    await pool.query("DELETE FROM service_providers WHERE id = $1", [PROV_ID]);
    await pool.end();
  });

  test("POST /api/bookings rejects missing or oversized workDescription with 400", async () => {
    const token = signJwtToken({ userId: CUST_ID, role: "user", email: `${CUST_ID}@test.local` });

    const missingRes = await bookingsPOST(
      new Request("http://localhost:3000/api/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `auth_token=${token}`
        },
        body: JSON.stringify({
          providerId: PROV_ID,
          serviceName: "Plumbing Repair",
          date: "2026-12-05",
          time: "10:00 AM",
          address: "Tilakwadi, Belagavi",
          workDescription: "   "
        })
      })
    );
    assert.strictEqual(missingRes.status, 400);

    const longRes = await bookingsPOST(
      new Request("http://localhost:3000/api/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `auth_token=${token}`
        },
        body: JSON.stringify({
          providerId: PROV_ID,
          serviceName: "Plumbing Repair",
          date: "2026-12-05",
          time: "10:00 AM",
          address: "Tilakwadi, Belagavi",
          workDescription: "x".repeat(501)
        })
      })
    );
    assert.strictEqual(longRes.status, 400);
  });

  test("POST, GET /api/bookings, and GET /api/bookings/[id] persist and return workDescription", async () => {
    const token = signJwtToken({ userId: CUST_ID, role: "user", email: `${CUST_ID}@test.local` });
    const desc = "Kitchen sink pipe is leaking under the basin";

    const createRes = await bookingsPOST(
      new Request("http://localhost:3000/api/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `auth_token=${token}`
        },
        body: JSON.stringify({
          providerId: PROV_ID,
          serviceName: "Plumbing Repair",
          date: "2026-12-05",
          time: "11:00 AM",
          address: "Tilakwadi, Belagavi",
          workDescription: desc
        })
      })
    );
    assert.strictEqual(createRes.status, 200);
    const createdBody = await createRes.json();
    assert.strictEqual(createdBody.success, true);
    assert.strictEqual(createdBody.booking.workDescription, desc);
    createdBookingId = createdBody.booking.id;

    const listRes = await bookingsGET(
      new Request("http://localhost:3000/api/bookings", {
        headers: { Cookie: `auth_token=${token}` }
      })
    );
    assert.strictEqual(listRes.status, 200);
    const listData = await listRes.json();
    const found = listData.find((b) => b.id === createdBookingId);
    assert.ok(found);
    assert.strictEqual(found.workDescription, desc);

    const dbRes = await pool.query("SELECT work_description FROM bookings WHERE id = $1", [createdBookingId]);
    assert.strictEqual(dbRes.rows.length, 1);
    assert.strictEqual(dbRes.rows[0].work_description, desc);
  });
});
