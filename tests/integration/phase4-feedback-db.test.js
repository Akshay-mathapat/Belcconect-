/**
 * BelConnect - Phase 4 Real PostgreSQL Feedback & Experience Management Integration Tests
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

suite("Phase 4 Real PostgreSQL Feedback & Experience Integration Tests", () => {
  if (!guard.shouldRun) {
    console.log(`[PHASE 4 INTEGRATION TESTS SKIPPED] ${guard.reason}`);
    return;
  }

  process.env.DATABASE_URL = guard.url;

  const pool = new Pool({
    connectionString: guard.url,
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 10000,
  });

  const sessionModule = require(path.join(rootDir, "frontend/src/lib/session.ts"));
  const feedbackRoute = require(path.join(rootDir, "frontend/src/app/api/feedback/route.ts"));
  const usabilityRoute = require(path.join(rootDir, "frontend/src/app/api/feedback/usability/route.ts"));
  const adminFeedbackRoute = require(path.join(rootDir, "frontend/src/app/api/admin/feedback/route.ts"));
  const adminFeedbackItemRoute = require(path.join(rootDir, "frontend/src/app/api/admin/feedback/[id]/route.ts"));
  const adminUsabilityRoute = require(path.join(rootDir, "frontend/src/app/api/admin/feedback/usability/route.ts"));
  const adminAuthMeRoute = require(path.join(rootDir, "frontend/src/app/api/admin/auth/me/route.ts"));
  const accountDeletion = require(path.join(rootDir, "frontend/src/lib/accountDeletion.ts"));

  const P4_PREFIX = "p4_int_";
  const userA = `${P4_PREFIX}user_a`;
  const userB = `${P4_PREFIX}user_b`;
  const adminUser = `${P4_PREFIX}admin`;

  let tokenA = "";
  let tokenB = "";
  let tokenAdmin = "";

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

  function makeAdminReq(url, method, token, body) {
    return makeReq(url, method, token, body, "__Host-admin_session");
  }

  before(async () => {
    await pool.query("DELETE FROM public.app_feedback WHERE user_id = ANY($1)", [[userA, userB]]).catch(() => {});
    await pool.query("DELETE FROM public.usability_test_sessions WHERE tester_id = ANY($1)", [[userA, userB]]).catch(() => {});
    await pool.query("DELETE FROM public.sessions WHERE user_id = ANY($1)", [[userA, userB, adminUser]]).catch(() => {});
    await pool.query("DELETE FROM public.admins WHERE id = $1", [adminUser]).catch(() => {});

    await pool.query(
      `INSERT INTO public.customers (id, email, name, phone, account_status)
       VALUES ($1, 'p4-a@test.local', 'Phase4 User A', '+919855555501', 'active'),
              ($2, 'p4-b@test.local', 'Phase4 User B', '+919855555502', 'active')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, account_status = 'active'`,
      [userA, userB]
    );

    await pool.query(
      `INSERT INTO public.admins (id, email, password_hash)
       VALUES ($1, 'p4-admin@test.local', '$argon2id$v=19$m=65536,t=3,p=1$mocked$mocked')
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
      [adminUser]
    );

    const queryRunner = (sql, params = []) => pool.query(sql, params);
    tokenA = (await sessionModule.createSession({ userId: userA, role: "user", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
    tokenB = (await sessionModule.createSession({ userId: userB, role: "user", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
    tokenAdmin = (await sessionModule.createSession({ userId: adminUser, role: "admin", client: "web", ip: "127.0.0.1" }, queryRunner)).rawToken;
  });

  after(async () => {
    await pool.query("DELETE FROM public.app_feedback WHERE user_id = ANY($1)", [[userA, userB]]).catch(() => {});
    await pool.query("DELETE FROM public.usability_test_sessions WHERE tester_id = ANY($1)", [[userA, userB]]).catch(() => {});
    await pool.query("DELETE FROM public.sessions WHERE user_id = ANY($1)", [[userA, userB, adminUser]]).catch(() => {});
    await pool.query("DELETE FROM public.account_deletion_requests WHERE user_id = ANY($1)", [[userA, userB]]).catch(() => {});
    await pool.query("DELETE FROM public.customers WHERE id = ANY($1)", [[userA, userB]]).catch(() => {});
    await pool.query("DELETE FROM public.admins WHERE id = $1", [adminUser]).catch(() => {});
    await pool.end();
  });

  test("1) Migration 042 columns and usability_test_sessions table exist", async () => {
    const cols = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'app_feedback'
         AND column_name = ANY($1)`,
      [["module", "issue_type", "status", "priority", "internal_notes", "user_response", "submission_fingerprint"]]
    );
    assert.equal(cols.rows.length, 7);

    const tbl = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'usability_test_sessions'`
    );
    assert.equal(tbl.rows.length, 1);
  });

  test("2) Feedback submission, validation, duplicate protection, and user history isolation", async () => {
    // Invalid rating rejected
    const badRating = await feedbackRoute.POST(
      makeReq("http://localhost:3000/api/feedback", "POST", tokenA, {
        category: "booking_flow",
        module: "booking",
        rating: 9,
        message: "Invalid rating test",
      })
    );
    assert.equal(badRating.status, 400);

    // Valid submission
    const okRes = await feedbackRoute.POST(
      makeReq("http://localhost:3000/api/feedback", "POST", tokenA, {
        category: "bug_report",
        module: "booking",
        rating: 4,
        easeOfUseRating: 5,
        message: "=HYPERLINK(\"http://evil.test\") Booking slot label clipped",
      })
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.ok(okBody.id);

    // Duplicate within 5 minutes rejected with 409
    const dupRes = await feedbackRoute.POST(
      makeReq("http://localhost:3000/api/feedback", "POST", tokenA, {
        category: "bug_report",
        module: "booking",
        rating: 4,
        message: "=HYPERLINK(\"http://evil.test\") Booking slot label clipped",
      })
    );
    assert.equal(dupRes.status, 409);

    // User B cannot see User A's feedback
    const histB = await (await feedbackRoute.GET(makeReq("http://localhost:3000/api/feedback", "GET", tokenB))).json();
    assert.equal(histB.items.length, 0);
  });

  test("3) Admin authorization, issue lifecycle (resolve & reopen), internal notes isolation, and CSV export", async () => {
    // Verify admin auth chain via /api/admin/auth/me first
    const adminMeRes = await adminAuthMeRoute.GET(
      makeAdminReq("http://localhost:3000/api/admin/auth/me", "GET", tokenAdmin)
    );
    const adminMeText = await adminMeRes.text();
    assert.equal(adminMeRes.status, 200, `Admin auth/me failed (${adminMeRes.status}): ${adminMeText}`);

    // Regular user cannot access admin feedback API
    const nonAdmin = await adminFeedbackRoute.GET(
      makeReq("http://localhost:3000/api/admin/feedback", "GET", tokenA)
    );
    assert.equal(nonAdmin.status, 403);

    // Admin fetches filtered list using __Host-admin_session cookie
    const adminListRes = await adminFeedbackRoute.GET(
      makeAdminReq("http://localhost:3000/api/admin/feedback?module=booking&status=new", "GET", tokenAdmin)
    );
    const adminListText = await adminListRes.text();
    assert.equal(adminListRes.status, 200, `Admin feedback GET failed (${adminListRes.status}): ${adminListText}`);
    const adminList = JSON.parse(adminListText);
    const target = adminList.items.find((i) => i.user_id === userA);
    assert.ok(target);

    // Admin updates status to resolved with internal note & user response
    const patchRes = await adminFeedbackItemRoute.PATCH(
      makeAdminReq(`http://localhost:3000/api/admin/feedback/${target.id}`, "PATCH", tokenAdmin, {
        status: "resolved",
        priority: "high",
        internalNotes: "SECRET_INTERNAL_DEV_NOTE",
        userResponse: "Fixed in latest release.",
        resolutionNotes: "Updated CSS layout",
        assignedTo: "admin-dev",
      }),
      { params: Promise.resolve({ id: target.id }) }
    );
    assert.equal(patchRes.status, 200);
    const patchBody = await patchRes.json();
    assert.equal(patchBody.item.status, "resolved");
    assert.ok(patchBody.item.resolved_at);

    // Reopen clears resolved_at
    const reopenRes = await adminFeedbackItemRoute.PATCH(
      makeAdminReq(`http://localhost:3000/api/admin/feedback/${target.id}`, "PATCH", tokenAdmin, {
        status: "in_progress",
      }),
      { params: Promise.resolve({ id: target.id }) }
    );
    assert.equal((await reopenRes.json()).item.resolved_at, null);

    // User A sees userResponse but NEVER internalNotes
    const histA = await (await feedbackRoute.GET(makeReq("http://localhost:3000/api/feedback", "GET", tokenA))).json();
    assert.equal(histA.items[0].userResponse, "Fixed in latest release.");
    assert.equal(histA.items[0].internal_notes, undefined);
    assert.equal(histA.items[0].internalNotes, undefined);

    // CSV export neutralizes formula injection
    const csvRes = await adminFeedbackRoute.GET(
      makeAdminReq("http://localhost:3000/api/admin/feedback?export=csv", "GET", tokenAdmin)
    );
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.match(csvText, /"'=HYPERLINK/);
    assert.doesNotMatch(csvText, /SECRET_INTERNAL_DEV_NOTE/);
  });

  test("4) Usability session submission and account deletion purges feedback + usability records", async () => {
    const utRes = await usabilityRoute.POST(
      makeReq("http://localhost:3000/api/feedback/usability", "POST", tokenA, {
        assignedTask: "Submit voluntary feedback",
        completed: true,
        timeTakenSeconds: 45,
        assistanceRequired: false,
        satisfactionRating: 5,
      })
    );
    assert.equal(utRes.status, 200);

    const adminUtRes = await adminUsabilityRoute.GET(
      makeAdminReq("http://localhost:3000/api/admin/feedback/usability", "GET", tokenAdmin)
    );
    const adminUtText = await adminUtRes.text();
    assert.equal(adminUtRes.status, 200, `Admin usability GET failed (${adminUtRes.status}): ${adminUtText}`);
    const nonAdminUtRes = await adminUsabilityRoute.GET(
      makeReq("http://localhost:3000/api/admin/feedback/usability", "GET", tokenA)
    );
    assert.equal(nonAdminUtRes.status, 403);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await accountDeletion.performAccountDeletionTx(client, userA, "customer", "p4-a@test.local", "+919855555501", "Test");
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const fbLeft = await pool.query("SELECT id FROM public.app_feedback WHERE user_id = $1", [userA]);
    const utLeft = await pool.query("SELECT id FROM public.usability_test_sessions WHERE tester_id = $1", [userA]);
    assert.equal(fbLeft.rows.length, 0);
    assert.equal(utLeft.rows.length, 0);
  });
});
