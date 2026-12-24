/**
 * BelConnect - Phase 1 Real PostgreSQL Booking Concurrency & Migration 040 Integration Tests
 * Requires TEST_DATABASE_URL pointing to an isolated local test database (never production).
 */

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { validateTestDatabaseUrl } = require("./db-guard");

const guard = validateTestDatabaseUrl();
const rootDir = path.resolve(__dirname, "../../");
const { Pool } = require(path.join(rootDir, "frontend/node_modules/pg"));

const suite = guard.shouldRun ? describe : describe.skip;

suite("Phase 1 Real PostgreSQL Migration 040 & Booking Concurrency Tests", () => {
  if (!guard.shouldRun) {
    console.log(`[INTEGRATION TESTS SKIPPED] ${guard.reason}`);
    return;
  }

  const pool = new Pool({
    connectionString: guard.url,
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 10000
  });

  const testCustomerA = "test-cust-conc-a";
  const testCustomerB = "test-cust-conc-b";
  const testProvider = "test-prov-conc-1";
  const createdBookingIds = [];

  before(async () => {
    await pool.query(
      `INSERT INTO public.customers (id, email, name, phone, account_status)
       VALUES ($1, 'conc-a@test.local', 'Conc Customer A', '+919000000001', 'active'),
              ($2, 'conc-b@test.local', 'Conc Customer B', '+919000000002', 'active')
       ON CONFLICT (id) DO NOTHING`,
      [testCustomerA, testCustomerB]
    );
    await pool.query(
      `INSERT INTO public.service_providers (id, email, name, phone, verification_status, is_verified, is_available, account_status)
       VALUES ($1, 'conc-pro@test.local', 'Conc Test Provider', '+919000000003', 'verified', TRUE, TRUE, 'active')
       ON CONFLICT (id) DO NOTHING`,
      [testProvider]
    );
  });

  after(async () => {
    if (createdBookingIds.length > 0) {
      await pool.query("DELETE FROM public.bookings WHERE id = ANY($1)", [createdBookingIds]).catch(() => {});
    }
    await pool.query("DELETE FROM public.bookings WHERE provider_id = $1", [testProvider]).catch(() => {});
    await pool.query("DELETE FROM public.service_providers WHERE id = $1", [testProvider]).catch(() => {});
    await pool.query("DELETE FROM public.customers WHERE id = ANY($1)", [[testCustomerA, testCustomerB]]).catch(() => {});
    await pool.end();
  });

  test("1) Migration 040 columns, indexes, and core tables (including 017-020 schema) exist", async () => {
    const colRes = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'idempotency_key'`
    );
    assert.strictEqual(colRes.rows.length, 1, "bookings.idempotency_key must exist");

    const idxRes = await pool.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'bookings'
         AND indexname IN ('idx_bookings_idempotency_key', 'idx_bookings_active_slot_unique')`
    );
    assert.strictEqual(idxRes.rows.length, 2, "Both migration 040 unique indexes must exist");

    const tablesRes = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1)`,
      [["bookings", "services", "customers", "service_providers", "calls", "sessions", "app_feedback", "jobs", "job_applications"]]
    );
    assert.strictEqual(tablesRes.rows.length, 9, "All core tables (including jobs/job_applications) must exist");
  });

  async function attemptTransactionalBooking({ customerId, providerId, date, time, idempotencyKey }) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `booking:${providerId}:${date}:${time.toLowerCase()}`
      ]);

      if (idempotencyKey) {
        const idemRes = await client.query(
          "SELECT id, provider_id, date, time, service_name FROM public.bookings WHERE customer_id = $1 AND idempotency_key = $2 LIMIT 1",
          [customerId, idempotencyKey]
        );
        if (idemRes.rows.length > 0) {
          const prev = idemRes.rows[0];
          const matches =
            prev.provider_id === providerId &&
            prev.date === date &&
            String(prev.time).trim().toLowerCase() === time.toLowerCase();
          await client.query("ROLLBACK");
          return matches ? { status: 200, replay: true, id: prev.id } : { status: 409, mismatch: true };
        }
      }

      const conflict = await client.query(
        `SELECT id FROM public.bookings
         WHERE provider_id = $1 AND date = $2 AND LOWER(TRIM(time)) = LOWER($3)
           AND (status IS NULL OR LOWER(status) NOT IN ('cancelled', 'rejected', 'declined', 'expired', 'providernoshow', 'customernoshow', 'completed'))
         LIMIT 1`,
        [providerId, date, time]
      );
      if (conflict.rows.length > 0) {
        await client.query("ROLLBACK");
        return { status: 409, conflict: true };
      }

      const seqRes = await client.query("SELECT nextval('booking_number_seq') AS n");
      const id = `B-${seqRes.rows[0].n}`;
      await client.query(
        `INSERT INTO public.bookings (id, customer_id, provider_id, provider_name, service_name, category, date, time, status, idempotency_key)
         VALUES ($1, $2, $3, 'Conc Test Provider', 'Plumbing', 'plumbing', $4, $5, 'Requested', $6)`,
        [id, customerId, providerId, date, time, idempotencyKey || null]
      );
      await client.query("COMMIT");
      createdBookingIds.push(id);
      return { status: 200, replay: false, id };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if (err && err.code === "23505") {
        return { status: 409, uniqueViolation: true };
      }
      throw err;
    } finally {
      client.release();
    }
  }

  test("2) Simultaneous booking requests for the same slot allow exactly 1 winner and reject others with 409", async () => {
    const results = await Promise.all([
      attemptTransactionalBooking({ customerId: testCustomerA, providerId: testProvider, date: "2027-01-15", time: "10:00 AM", idempotencyKey: "k-sim-1" }),
      attemptTransactionalBooking({ customerId: testCustomerB, providerId: testProvider, date: "2027-01-15", time: "10:00 AM", idempotencyKey: "k-sim-2" }),
      attemptTransactionalBooking({ customerId: testCustomerA, providerId: testProvider, date: "2027-01-15", time: "10:00 AM", idempotencyKey: "k-sim-3" })
    ]);

    const successes = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);
    assert.strictEqual(successes.length, 1, "Exactly 1 simultaneous booking must succeed");
    assert.strictEqual(conflicts.length, 2, "Competing simultaneous bookings must receive 409");
  });

  test("3) Idempotency key replay returns same booking and mismatch returns 409", async () => {
    const r1 = await attemptTransactionalBooking({
      customerId: testCustomerA,
      providerId: testProvider,
      date: "2027-01-16",
      time: "11:00 AM",
      idempotencyKey: "k-idem-reuse"
    });
    assert.strictEqual(r1.status, 200);

    const replay = await attemptTransactionalBooking({
      customerId: testCustomerA,
      providerId: testProvider,
      date: "2027-01-16",
      time: "11:00 AM",
      idempotencyKey: "k-idem-reuse"
    });
    assert.strictEqual(replay.status, 200);
    assert.strictEqual(replay.replay, true);
    assert.strictEqual(replay.id, r1.id);

    const mismatch = await attemptTransactionalBooking({
      customerId: testCustomerA,
      providerId: testProvider,
      date: "2027-01-17",
      time: "02:00 PM",
      idempotencyKey: "k-idem-reuse"
    });
    assert.strictEqual(mismatch.status, 409);
    assert.strictEqual(mismatch.mismatch, true);
  });

  test("4) Cancelled and Expired bookings allow rebooking the same slot", async () => {
    const first = await attemptTransactionalBooking({
      customerId: testCustomerA,
      providerId: testProvider,
      date: "2027-01-18",
      time: "03:00 PM",
      idempotencyKey: "k-cancel-1"
    });
    assert.strictEqual(first.status, 200);

    await pool.query("UPDATE public.bookings SET status = 'Cancelled' WHERE id = $1", [first.id]);
    const afterCancel = await attemptTransactionalBooking({
      customerId: testCustomerB,
      providerId: testProvider,
      date: "2027-01-18",
      time: "03:00 PM",
      idempotencyKey: "k-cancel-2"
    });
    assert.strictEqual(afterCancel.status, 200, "Rebooking after Cancelled must succeed");

    await pool.query("UPDATE public.bookings SET status = 'Expired' WHERE id = $1", [afterCancel.id]);
    const afterExpire = await attemptTransactionalBooking({
      customerId: testCustomerA,
      providerId: testProvider,
      date: "2027-01-18",
      time: "03:00 PM",
      idempotencyKey: "k-expire-3"
    });
    assert.strictEqual(afterExpire.status, 200, "Rebooking after Expired must succeed");
  });

  test("5) Failed transaction rolls back cleanly with zero partial rows", async () => {
    const client = await pool.connect();
    const rollbackId = "B-ROLLBACK-TEST-001";
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO public.bookings (id, customer_id, provider_id, provider_name, service_name, category, date, time, status)
         VALUES ($1, $2, $3, 'Conc Test Provider', 'Plumbing', 'plumbing', '2027-01-20', '05:00 PM', 'Requested')`,
        [rollbackId, testCustomerA, testProvider]
      );
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    const check = await pool.query("SELECT id FROM public.bookings WHERE id = $1", [rollbackId]);
    assert.strictEqual(check.rows.length, 0, "Rolled-back booking must not exist");
  });
});
