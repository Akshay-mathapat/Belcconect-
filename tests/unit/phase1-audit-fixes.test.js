const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "../../");

describe("Phase 1 Audit Fixes (AUD-001, AUD-002, AUD-003, AUD-006)", () => {
  test("AUD-001: Bookings route uses transaction, advisory lock, idempotency, date validation, and authoritative provider/service", () => {
    const code = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/bookings/route.ts"), "utf-8");
    assert.ok(code.includes("pg_advisory_xact_lock"), "Must use PostgreSQL advisory transaction lock");
    assert.ok(code.includes("idempotency_key"), "Must support idempotency_key");
    assert.ok(code.includes("Cannot book an appointment in the past"), "Must reject past dates");
    assert.ok(!code.includes("Ramesh Sharma"), "Must not contain hardcoded fallback provider name");
    assert.ok(code.includes("authoritativeProviderName"), "Must use authoritative provider name from DB");
    assert.ok(code.includes("Selected provider does not offer the requested service"), "Must verify provider offers service");

    const mig040 = path.join(rootDir, "database/migrations/040_booking_concurrency_and_idempotency.sql");
    assert.ok(fs.existsSync(mig040), "Migration 040 must exist");
    const sql = fs.readFileSync(mig040, "utf-8");
    assert.ok(sql.includes("idx_bookings_active_slot_unique"), "Must define partial unique index for active slots");
    assert.ok(sql.includes("'cancelled'"), "Partial index must allow rebooking after cancellation");
  });

  test("AUD-001 behavioral: concurrent/idempotent/cancel+rebook slot simulation", () => {
    const activeStatuses = new Set(["requested", "pending", "accepted", "confirmed", "ontheway", "arrived", "started", "in progress"]);
    const rows = [];

    function createBooking({ customerId, providerId, date, time, serviceName = "Plumbing", idempotencyKey }) {
      if (idempotencyKey) {
        const replay = rows.find((r) => r.customerId === customerId && r.idempotencyKey === idempotencyKey);
        if (replay) {
          const matches =
            replay.providerId === providerId &&
            replay.date === date &&
            replay.time.toLowerCase() === time.toLowerCase() &&
            replay.serviceName.toLowerCase() === serviceName.toLowerCase();
          if (!matches) return { status: 409, error: "Idempotency key reused with different request data" };
          return { status: 200, idempotentReplay: true, booking: replay };
        }
      }
      const conflict = rows.find(
        (r) =>
          r.providerId === providerId &&
          r.date === date &&
          r.time.toLowerCase() === time.toLowerCase() &&
          activeStatuses.has(r.status.toLowerCase())
      );
      if (conflict) return { status: 409, error: "Slot already booked" };
      const created = { id: `B-${rows.length + 1}`, customerId, providerId, date, time, serviceName, status: "Requested", idempotencyKey };
      rows.push(created);
      return { status: 200, idempotentReplay: false, booking: created };
    }

    const r1 = createBooking({ customerId: "c1", providerId: "p1", date: "2026-12-30", time: "10:00 AM", idempotencyKey: "k1" });
    assert.strictEqual(r1.status, 200);

    // Duplicate click with same idempotencyKey replays safely
    const rReplay = createBooking({ customerId: "c1", providerId: "p1", date: "2026-12-30", time: "10:00 AM", idempotencyKey: "k1" });
    assert.strictEqual(rReplay.idempotentReplay, true);
    assert.strictEqual(rows.length, 1);

    // Reuse of same idempotencyKey with different booking data is rejected with 409
    const rMismatch = createBooking({ customerId: "c1", providerId: "p1", date: "2026-12-31", time: "11:00 AM", idempotencyKey: "k1" });
    assert.strictEqual(rMismatch.status, 409);

    // Concurrent second customer on same slot is rejected with 409
    const r2 = createBooking({ customerId: "c2", providerId: "p1", date: "2026-12-30", time: "10:00 AM", idempotencyKey: "k2" });
    assert.strictEqual(r2.status, 409);

    // Cancel first booking, then rebook same slot succeeds
    rows[0].status = "Cancelled";
    const r3 = createBooking({ customerId: "c2", providerId: "p1", date: "2026-12-30", time: "10:00 AM", idempotencyKey: "k3" });
    assert.strictEqual(r3.status, 200);
  });

  test("AUD-002: useAuthStore does not persist usersList or web tokens and clears usersList on logout", () => {
    const code = fs.readFileSync(path.join(rootDir, "frontend/src/store/useAuthStore.ts"), "utf-8");
    assert.ok(code.includes("usersList: []"), "logout() must clear usersList");
    const partializeIdx = code.indexOf("partialize:");
    const partializeBlock = code.slice(partializeIdx, partializeIdx + 500);
    assert.ok(!partializeBlock.includes("usersList: state.usersList"), "Must not persist usersList");
    assert.ok(partializeBlock.includes("_omittedToken"), "Must omit token from web localStorage persistence");
    assert.ok(code.includes("onRehydrateStorage"), "Must scrub legacy usersList and web token on upgrade hydration");
  });

  test("AUD-003: sw.js bumps cache, bypasses RSC, and respects Cache-Control private/no-store", () => {
    const sw = fs.readFileSync(path.join(rootDir, "frontend/public/sw.js"), "utf-8");
    assert.ok(sw.includes("belconnect-cache-v4"), "Must bump cache version to invalidate old entries");
    assert.ok(sw.includes("_rsc") && sw.includes("text/x-component"), "Must bypass Next.js RSC requests");
    assert.ok(sw.includes('"private"') && sw.includes('"no-store"'), "Must check Cache-Control private and no-store");
  });

  test("AUD-006: DB SSL supports DATABASE_CA_CERT, feedback route is rate-limited, and 500 errors are sanitized", () => {
    const dbCode = fs.readFileSync(path.join(rootDir, "frontend/src/lib/db.ts"), "utf-8");
    const serverCode = fs.readFileSync(path.join(rootDir, "backend/src/server.js"), "utf-8");
    assert.ok(dbCode.includes("DATABASE_CA_CERT"), "db.ts must support DATABASE_CA_CERT");
    assert.ok(serverCode.includes("DATABASE_CA_CERT"), "backend/src/server.js must support DATABASE_CA_CERT");

    const feedbackCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/feedback/route.ts"), "utf-8");
    assert.ok(feedbackCode.includes("checkRateLimit"), "/api/feedback must enforce rate limiting");
    assert.ok(!feedbackCode.includes("error.message"), "/api/feedback must not expose raw error.message");

    const availCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/provider/availability/route.ts"), "utf-8");
    assert.ok(!availCode.includes("error: error.message"), "/api/provider/availability GET must not expose raw error.message");
  });

  test("AUD-006 behavioral: db.ts activates rejectUnauthorized: true when DATABASE_CA_CERT is configured", async () => {
    const dbPath = path.resolve(rootDir, "frontend/src/lib/db.ts");
    const saved = { ...process.env };
    try {
      process.env.NODE_ENV = "production";
      delete process.env.BELCONNECT_TEST_MODE;
      process.env.DATABASE_URL = "postgresql://user:pass@dpg-example.singapore-postgres.render.com:5432/belconnect";
      process.env.DATABASE_CA_CERT = "-----BEGIN CERTIFICATE-----\\nTESTCERT\\n-----END CERTIFICATE-----";
      delete globalThis.postgresPool;
      delete require.cache[require.resolve(dbPath)];
      const dbMod = require(dbPath);
      const pool = dbMod.getPool();
      assert.strictEqual(pool.options.ssl.rejectUnauthorized, true, "Must enforce rejectUnauthorized: true with DATABASE_CA_CERT");
      assert.ok(pool.options.ssl.ca.includes("BEGIN CERTIFICATE"), "Must pass decoded CA certificate");
      await pool.end().catch(() => {});
    } finally {
      process.env = saved;
      delete globalThis.postgresPool;
    }
  });
});
