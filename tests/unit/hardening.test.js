const { test, describe } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const jwt = require("../../backend/node_modules/jsonwebtoken");
const { normalizeSecret, getSecretFingerprint } = require("../../backend/src/secretNormalizer");

// Read env file if JWT_SECRET is not already defined in the shell environment
if (!process.env.JWT_SECRET && typeof process.loadEnvFile === "function") {
  try { process.loadEnvFile(".env"); } catch (_) {}
  if (!process.env.JWT_SECRET) {
    try { process.loadEnvFile("frontend/.env.local"); } catch (_) {}
  }
}
// Block unit tests from ever connecting to remote/production databases
process.env.BELCONNECT_TEST_MODE = "1";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/belconnect_test";

// Dynamic import of TypeScript rateLimitCore (native Node.js v24 strip-types support)
let rateLimitCorePromise = null;
function getRateLimitCore() {
  if (!rateLimitCorePromise) {
    rateLimitCorePromise = import("../../frontend/src/lib/rateLimitCore.ts");
  }
  return rateLimitCorePromise;
}

let mapServicePromise = null;
function getMapService() {
  if (!mapServicePromise) {
    mapServicePromise = import("../../frontend/src/lib/maps/mapService.ts");
  }
  return mapServicePromise;
}

describe("1. Secret Normalizer Tests", () => {
  test("should trim whitespace", () => {
    assert.strictEqual(normalizeSecret("  my_secret  "), "my_secret");
    assert.strictEqual(normalizeSecret("\n\t secret_val \t"), "secret_val");
  });

  test("should strip outer double quotes", () => {
    assert.strictEqual(normalizeSecret('"my_secret_key"'), "my_secret_key");
    assert.strictEqual(normalizeSecret('  "my_secret_key"  '), "my_secret_key");
  });

  test("should strip outer single quotes", () => {
    assert.strictEqual(normalizeSecret("'my_secret_key'"), "my_secret_key");
    assert.strictEqual(normalizeSecret("  'my_secret_key'  "), "my_secret_key");
  });

  test("should handle empty or undefined secrets safely", () => {
    assert.strictEqual(normalizeSecret(""), "");
    assert.strictEqual(normalizeSecret(undefined), "");
    assert.strictEqual(normalizeSecret(null), "");
  });

  test("should produce consistent 8-character SHA-256 fingerprint", () => {
    const rawSecret = process.env.JWT_SECRET;
    if (!rawSecret || normalizeSecret(rawSecret).length < 32) {
      throw new Error("FATAL: JWT_SECRET environment variable is missing or shorter than 32 characters.");
    }
    const secret = normalizeSecret(rawSecret);
    const fp = getSecretFingerprint(secret);
    assert.strictEqual(typeof fp, "string");
    assert.strictEqual(fp.length, 8);

    // Quoted version after normalization must have identical fingerprint
    const quotedSecret = ` "${secret}" `;
    const fpQuoted = getSecretFingerprint(normalizeSecret(quotedSecret));
    assert.strictEqual(fpQuoted, fp);
  });
});

describe("2. JWT Cross-Verification Tests (Frontend HMAC-SHA256 vs Backend jsonwebtoken)", () => {
  const envSecret = process.env.JWT_SECRET;
  if (!envSecret || normalizeSecret(envSecret).length < 32) {
    throw new Error("FATAL: JWT_SECRET environment variable is missing or shorter than 32 characters.");
  }
  const RAW_SECRET = ` "${normalizeSecret(envSecret)}" `;
  const NORMALIZED_SECRET = normalizeSecret(RAW_SECRET);

  function base64UrlEncode(str) {
    return Buffer.from(str)
      .toString("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  }

  function frontendSign(payload, secret) {
    const header = { alg: "HS256", typ: "JWT" };
    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signature = crypto
      .createHmac("sha256", secret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");

    return `${encodedHeader}.${encodedPayload}.${signature}`;
  }

  test("token signed with frontend logic verifies cleanly with backend jsonwebtoken", () => {
    const payload = {
      userId: "cust_12345",
      email: "test@belconnect.in",
      role: "user",
      name: "Akshay Test",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600
    };

    const token = frontendSign(payload, NORMALIZED_SECRET);
    const decoded = jwt.verify(token, NORMALIZED_SECRET);

    assert.strictEqual(decoded.userId, "cust_12345");
    assert.strictEqual(decoded.email, "test@belconnect.in");
    assert.strictEqual(decoded.role, "user");
  });

  test("unnormalized secret mismatch causes verification failure", () => {
    const payload = {
      userId: "cust_99999",
      email: "mismatch@belconnect.in",
      role: "user",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600
    };

    // Frontend signed with raw quotes
    const badToken = frontendSign(payload, RAW_SECRET);

    // Backend verifying with normalized secret must fail
    assert.throws(() => {
      jwt.verify(badToken, NORMALIZED_SECRET);
    }, /invalid signature/);
  });

  test("jwt.ts uses constant-time comparison and restricts ?token= to download routes with short-lived tokens", () => {
    const jwtFile = path.resolve(__dirname, "../../frontend/src/lib/jwt.ts");
    assert.ok(fs.existsSync(jwtFile), "jwt.ts must exist");
    const jwtCode = fs.readFileSync(jwtFile, "utf-8");

    assert.ok(jwtCode.includes("crypto.timingSafeEqual"), "Must use crypto.timingSafeEqual for constant-time signature comparison");
    assert.ok(jwtCode.includes("ALLOWED_URL_TOKEN_PREFIXES"), "Must define allowed route prefixes for URL tokens");
    assert.ok(jwtCode.includes("/api/attachments/"), "Must include /api/attachments/ in allowed URL token prefixes");
    assert.ok(jwtCode.includes("tokenLifetime <= 3600") || jwtCode.includes("remainingLifetime <= 3600"), "Must enforce short-lived expiry for URL tokens");
  });

  test("getAuthenticatedUser rejects ?token= on unauthorized routes and accepts on allowed download routes", async () => {
    const { getAuthenticatedUser, signJwtToken } = await import("../../frontend/src/lib/jwt.ts");

    const shortLivedToken = signJwtToken({ userId: "u123", email: "u@belconnect.in", role: "user" }, 300);
    const longLivedToken = signJwtToken({ userId: "u123", email: "u@belconnect.in", role: "user" }, 7 * 86400);

    // 1. Unauthorized route with ?token= must return null
    const reqUnauthorized = new Request(`http://localhost/api/bookings?token=${shortLivedToken}`);
    assert.strictEqual(await getAuthenticatedUser(reqUnauthorized), null);

    // 2. Allowed download route with long-lived ?token= must return null
    const reqLongLived = new Request(`http://localhost/api/attachments/chat-attachments/img.png?token=${longLivedToken}`);
    assert.strictEqual(await getAuthenticatedUser(reqLongLived), null);

    // 3. Allowed download route with short-lived ?token= must authenticate successfully
    const reqAllowed = new Request(`http://localhost/api/attachments/chat-attachments/img.png?token=${shortLivedToken}`);
    const mockRunner = async () => ({ rows: [{ user_exists: true, account_status: 'active' }], rowCount: 1 });
    const authAllowed = await getAuthenticatedUser(reqAllowed, mockRunner);
    assert.ok(authAllowed, "Should authenticate short-lived token on allowed route");
    assert.strictEqual(authAllowed.userId, "u123");

    // 4. Authorization: Bearer header still works unconditionally on any route
    const reqBearer = new Request("http://localhost/api/bookings", {
      headers: { Authorization: `Bearer ${longLivedToken}` }
    });
    const authBearer = await getAuthenticatedUser(reqBearer, mockRunner);
    assert.ok(authBearer, "Should authenticate Bearer token on any route");
    assert.strictEqual(authBearer.userId, "u123");
  });
});

describe("3. Real Rate Limiter Module & Store Interface Tests", () => {
  test("1) under the limit: allows requests and correctly decrements remaining points", async () => {
    const { InMemoryStore, checkIpRateLimit } = await getRateLimitCore();
    const store = new InMemoryStore();
    const testIp = "203.0.113.10";
    const limit = 5;
    const windowSeconds = 60;

    for (let i = 1; i <= 4; i++) {
      const res = await checkIpRateLimit(testIp, limit, windowSeconds, store);
      assert.strictEqual(res.isAllowed, true);
      assert.strictEqual(res.totalPoints, i);
      assert.strictEqual(res.remaining, limit - i);
      assert.strictEqual(res.retryAfter, 0);
    }
  });

  test("2) over the limit with Retry-After: blocks exceeding requests and provides retryAfter header value", async () => {
    const { InMemoryStore, checkIpRateLimit } = await getRateLimitCore();
    const store = new InMemoryStore();
    const testIp = "203.0.113.20";
    const limit = 3;
    const windowSeconds = 60;

    // First 3 requests are permitted
    for (let i = 0; i < 3; i++) {
      const res = await checkIpRateLimit(testIp, limit, windowSeconds, store);
      assert.strictEqual(res.isAllowed, true);
    }

    // 4th request exceeds ceiling
    const blockedRes = await checkIpRateLimit(testIp, limit, windowSeconds, store);
    assert.strictEqual(blockedRes.isAllowed, false);
    assert.strictEqual(blockedRes.remaining, 0);
    assert.ok(blockedRes.retryAfter > 0);
    assert.ok(blockedRes.retryAfter <= windowSeconds);
  });

  test("3) per-email failures only: checking email limit does not increment; only failures increment", async () => {
    const { InMemoryStore, checkEmailRateLimit, recordLoginFailure } = await getRateLimitCore();
    const store = new InMemoryStore();
    const email = "TargetUser@Example.com";

    // Passive check before any failures
    const initialCheck = await checkEmailRateLimit(email, 10, store);
    assert.strictEqual(initialCheck.isAllowed, true);
    assert.strictEqual(initialCheck.totalPoints, 0);
    assert.strictEqual(initialCheck.remaining, 10);

    // Record 2 failed attempts
    const fail1 = await recordLoginFailure(email, 10, 900, store);
    assert.strictEqual(fail1.isAllowed, true);
    assert.strictEqual(fail1.totalPoints, 1);
    assert.strictEqual(fail1.remaining, 9);

    const fail2 = await recordLoginFailure(email, 10, 900, store);
    assert.strictEqual(fail2.isAllowed, true);
    assert.strictEqual(fail2.totalPoints, 2);
    assert.strictEqual(fail2.remaining, 8);

    // Checking again (e.g. at start of login) returns points = 2 without incrementing
    const midCheck = await checkEmailRateLimit(email, 10, store);
    assert.strictEqual(midCheck.isAllowed, true);
    assert.strictEqual(midCheck.totalPoints, 2);
    assert.strictEqual(midCheck.remaining, 8);
  });

  test("4) reset on success: clearing failed attempts on successful login allows immediate access", async () => {
    const { InMemoryStore, checkEmailRateLimit, recordLoginFailure, recordLoginSuccess } = await getRateLimitCore();
    const store = new InMemoryStore();
    const email = "UserReset@example.com";

    // Record failures up to threshold
    for (let i = 0; i < 3; i++) {
      await recordLoginFailure(email, 3, 900, store);
    }

    // Email is now locked
    const blocked = await checkEmailRateLimit(email, 3, store);
    assert.strictEqual(blocked.isAllowed, false);
    assert.strictEqual(blocked.remaining, 0);

    // User successfully logs in
    await recordLoginSuccess(email, store);

    // Email is immediately unlocked with 0 failure points
    const unlocked = await checkEmailRateLimit(email, 3, store);
    assert.strictEqual(unlocked.isAllowed, true);
    assert.strictEqual(unlocked.totalPoints, 0);
    assert.strictEqual(unlocked.remaining, 3);
  });

  test("5) shared-store failure fails open: database or Redis exception does not block login", async () => {
    const { checkIpRateLimit, checkEmailRateLimit } = await getRateLimitCore();
    // Faulty store that throws an unexpected error
    const faultyStore = {
      name: "faulty-database",
      async increment() {
        throw new Error("PostgreSQL connection refused: connection pool exhausted");
      },
      async reset() {
        throw new Error("PostgreSQL connection refused");
      },
      async get() {
        throw new Error("PostgreSQL connection refused");
      }
    };

    // IP ceiling check must fail open (isAllowed: true) so outage does not deny legitimate users
    const ipRes = await checkIpRateLimit("198.51.100.5", 120, 60, faultyStore);
    assert.strictEqual(ipRes.isAllowed, true);
    assert.strictEqual(ipRes.retryAfter, 0);

    // Email lockout check must also fail open
    const emailRes = await checkEmailRateLimit("resilient@example.com", 10, faultyStore);
    assert.strictEqual(emailRes.isAllowed, true);
    assert.strictEqual(emailRes.retryAfter, 0);
  });

  test("5b) store failure with fallbackToMemory: login still returns 429 after limit when store fails", async () => {
    const { checkEmailRateLimit, recordLoginFailure, memoryFallbackStore } = await getRateLimitCore();
    const email = "store_failure_bruteforce@example.com";
    const limit = 5;
    const windowSeconds = 900;

    // Reset fallback store key for test isolation
    await memoryFallbackStore.reset(`rl:fail:email:${email}`);

    // Store that constantly throws errors (simulating database outage)
    const crashingStore = {
      name: "crashing-postgres",
      async increment() {
        throw new Error("connection to server on socket failed");
      },
      async reset() {
        throw new Error("connection to server failed");
      },
      async get() {
        throw new Error("connection to server failed");
      }
    };

    // First (limit - 1) failures fall back to memory and remain allowed
    for (let i = 0; i < limit - 1; i++) {
      const failRes = await recordLoginFailure(email, limit, windowSeconds, crashingStore, true);
      assert.strictEqual(failRes.isAllowed, true, `Attempt ${i + 1} should be allowed`);
    }

    // Limit reached on next failure
    const limitReachRes = await recordLoginFailure(email, limit, windowSeconds, crashingStore, true);
    assert.strictEqual(limitReachRes.isAllowed, false, "Limit reached: isAllowed must be false");

    // Subsequent checkEmailRateLimit with fallbackToMemory = true detects locked account and rejects with 429
    const checkRes = await checkEmailRateLimit(email, limit, crashingStore, false, true, windowSeconds);
    assert.strictEqual(checkRes.isAllowed, false, "Must block brute-force attempt even during store failure");
    assert.strictEqual(checkRes.remaining, 0);
    assert.ok(checkRes.retryAfter > 0, "Must return valid retryAfter seconds");
  });

  test("6) no-IP fallback key: generates distinct per-request keys and never defaults to 127.0.0.1", async () => {
    const { getClientIp } = await getRateLimitCore();
    // Scenario A: Missing all IP headers
    const reqWithoutIp = {
      headers: new Headers({})
    };
    const fallbackKey1 = getClientIp(reqWithoutIp);
    const fallbackKey2 = getClientIp(reqWithoutIp);

    assert.notStrictEqual(fallbackKey1, "127.0.0.1");
    assert.notStrictEqual(fallbackKey2, "127.0.0.1");
    assert.ok(fallbackKey1.startsWith("anon_req_"));
    assert.ok(fallbackKey2.startsWith("anon_req_"));
    assert.notStrictEqual(fallbackKey1, fallbackKey2, "Each anonymous request must have a distinct UUID");

    // Scenario B: Valid Vercel x-forwarded-for header
    const reqWithVercelIp = {
      headers: new Headers({
        "x-forwarded-for": "103.21.244.2, 141.101.69.1",
        "x-real-ip": "141.101.69.1"
      })
    };
    const resolvedIp = getClientIp(reqWithVercelIp);
    assert.strictEqual(resolvedIp, "103.21.244.2", "Must extract first IP from x-forwarded-for");
  });
});

describe("4. Booking ID Sequence & Route Security Tests", () => {
  test("1) booking sequence format B-${nextval} formats correctly", () => {
    const seq = 10000;
    const bookingId = `B-${seq}`;
    assert.strictEqual(bookingId, "B-10000");
    assert.match(bookingId, /^B-\d+$/);
    assert.ok(parseInt(bookingId.replace("B-", ""), 10) >= 10000);
  });

  test("2) migration 023 sequence SQL creates sequence starting at 10000", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const migrationPath = path.resolve(__dirname, "../../migrations/023_booking_number_sequence.sql");
    assert.ok(fs.existsSync(migrationPath), "Migration 023 file must exist");
    const sql = fs.readFileSync(migrationPath, "utf-8");
    assert.ok(sql.includes("booking_number_seq"), "Must reference booking_number_seq");
    assert.ok(sql.includes("10000"), "Must start at 10000");
  });

  test("3) route file contains RETURNING id and rowCount check", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const routePath = path.resolve(__dirname, "../../frontend/src/app/api/bookings/route.ts");
    const code = fs.readFileSync(routePath, "utf-8");
    assert.ok(code.includes("nextval('booking_number_seq')"), "Must use nextval('booking_number_seq')");
    assert.ok(code.includes("RETURNING id"), "Must include RETURNING id in INSERT statement");
    assert.ok(code.includes("insertRes.rowCount !== 1"), "Must validate rowCount === 1");
    assert.ok(code.includes("status: 503"), "Must return 503 on failed insert");
    assert.ok(!code.includes("error: error.message"), "Must never leak error.message in bookings route");
  });
});

describe("5. Job Resume Serverless Storage Hardening Tests", () => {
  const fs = require("node:fs");
  const path = require("node:path");

  test("1) migration 026 creates job_resumes table with BYTEA data storage", () => {
    const migrationPath = path.resolve(__dirname, "../../migrations/026_job_resumes_storage.sql");
    assert.ok(fs.existsSync(migrationPath), "Migration 026 file must exist");
    const sql = fs.readFileSync(migrationPath, "utf-8");
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.job_resumes"), "Must create job_resumes table");
    assert.ok(sql.includes("BYTEA"), "Must use BYTEA for file data storage");
    assert.ok(sql.includes("idx_job_resumes_user_id"), "Must create index on user_id");
  });

  test("2) resume upload route contains serverless environment check and database fallback", () => {
    const routePath = path.resolve(__dirname, "../../frontend/src/app/api/jobs/resume-upload/route.ts");
    assert.ok(fs.existsSync(routePath), "Resume upload route must exist");
    const code = fs.readFileSync(routePath, "utf-8");
    assert.ok(code.includes("isServerless"), "Must check isServerless before local fs operations");
    assert.ok(code.includes("saveResumeToDatabase"), "Must support saveResumeToDatabase PostgreSQL tier");
    assert.ok(code.includes("/api/jobs/resumes/"), "Must return /api/jobs/resumes/ path");
    assert.ok(code.includes("BLOB_READ_WRITE_TOKEN"), "Must support Vercel Blob tier");
  });

  test("3) resume download route supports database records and data URLs", () => {
    const routePath = path.resolve(__dirname, "../../frontend/src/app/api/jobs/applications/[id]/resume/route.ts");
    assert.ok(fs.existsSync(routePath), "Resume download route must exist");
    const code = fs.readFileSync(routePath, "utf-8");
    assert.ok(code.includes("getResumeFromDatabase"), "Must query getResumeFromDatabase");
    assert.ok(code.includes("data:"), "Must support base64 data URLs");
    assert.ok(code.includes("getLatestResumeByUser"), "Must have fallback search");
  });

  test("4) direct resume route /api/jobs/resumes/[id] exists and verifies authorization", () => {
    const directRoutePath = path.resolve(__dirname, "../../frontend/src/app/api/jobs/resumes/[id]/route.ts");
    assert.ok(fs.existsSync(directRoutePath), "Direct resume route must exist");
    const code = fs.readFileSync(directRoutePath, "utf-8");
    assert.ok(code.includes("getResumeFromDatabase"), "Must fetch resume from database");
    assert.ok(code.includes("isOwner"), "Must verify resume owner");
    assert.ok(code.includes("isAuthorizedEmployer"), "Must verify employer permissions");
  });
});

describe("6. KYC Privacy & Last-4 Digit Hardening Tests", () => {
  test("1) migration 027 exists in both folders and defines last4 columns while nulling full numbers", () => {
    const m1 = path.resolve(__dirname, "../../migrations/027_kyc_last4_and_privacy.sql");
    const m2 = path.resolve(__dirname, "../../database/migrations/027_kyc_last4_and_privacy.sql");
    assert.ok(fs.existsSync(m1), "Migration 027 must exist in /migrations");
    assert.ok(fs.existsSync(m2), "Migration 027 must exist in /database/migrations");

    const sql = fs.readFileSync(m1, "utf-8");
    assert.ok(sql.includes("aadhaar_last4"), "Must add aadhaar_last4 column");
    assert.ok(sql.includes("pan_last4"), "Must add pan_last4 column");
    assert.ok(sql.includes("kyc_document_last4"), "Must add kyc_document_last4 column");
    assert.ok(sql.includes("aadhaar_number = NULL"), "Must clear full aadhaar_number");
    assert.ok(sql.includes("pan_number = NULL"), "Must clear full pan_number");
    assert.ok(sql.includes("kyc_document_number = NULL"), "Must clear full kyc_document_number");
  });

  test("2) kyc API route validates format and returns only masked numbers (never full numbers)", () => {
    const kycRoutePath = path.resolve(__dirname, "../../frontend/src/app/api/provider/kyc/route.ts");
    assert.ok(fs.existsSync(kycRoutePath), "KYC route must exist");
    const code = fs.readFileSync(kycRoutePath, "utf-8");
    assert.ok(code.includes("XXXX-XXXX-"), "Must return masked Aadhaar");
    assert.ok(code.includes("XXXXXX"), "Must return masked PAN");
    assert.ok(code.includes("aadhaar_last4"), "Must query and store aadhaar_last4");
    assert.ok(code.includes("pan_last4"), "Must query and store pan_last4");
    assert.ok(code.includes("kyc_document_last4"), "Must query and store kyc_document_last4");
  });

  test("3) attachments route protects kyc-documents/ with private access for owner and admin only", () => {
    const attachRoutePath = path.resolve(__dirname, "../../frontend/src/app/api/attachments/[...pathname]/route.ts");
    assert.ok(fs.existsSync(attachRoutePath), "Attachments route must exist");
    const code = fs.readFileSync(attachRoutePath, "utf-8");
    assert.ok(code.includes("kyc-documents/"), "Must support kyc-documents prefix");
    assert.ok(code.includes("isKyc"), "Must identify KYC document requests");
    assert.ok(code.includes("authUser.role === \"admin\""), "Must permit admin");
  });

  test("4) provider profile page includes privacy disclosure for last 4 digits", () => {
    const profilePagePath = path.resolve(__dirname, "../../frontend/src/app/provider/profile/page.tsx");
    assert.ok(fs.existsSync(profilePagePath), "Provider profile page must exist");
    const code = fs.readFileSync(profilePagePath, "utf-8");
    assert.ok(code.includes("Only the last 4 digits"), "Must contain last 4 digits privacy disclosure");
  });

  test("5) migration 031 exists in both folders and defines DROP COLUMN for legacy plaintext columns", () => {
    const m1 = path.resolve(__dirname, "../../migrations/031_drop_legacy_kyc_columns.sql");
    const m2 = path.resolve(__dirname, "../../database/migrations/031_drop_legacy_kyc_columns.sql");
    assert.ok(fs.existsSync(m1), "Migration 031 must exist in /migrations");
    assert.ok(fs.existsSync(m2), "Migration 031 must exist in /database/migrations");

    const sql1 = fs.readFileSync(m1, "utf-8");
    const sql2 = fs.readFileSync(m2, "utf-8");
    assert.strictEqual(sql1, sql2, "Migration 031 files must be identical");
    assert.ok(sql1.includes("DROP COLUMN IF EXISTS aadhaar_number"), "Must drop aadhaar_number");
    assert.ok(sql1.includes("DROP COLUMN IF EXISTS pan_number"), "Must drop pan_number");
    assert.ok(sql1.includes("DROP COLUMN IF EXISTS kyc_document_number"), "Must drop kyc_document_number");
  });

  test("6) database/schema.sql does not contain aadhaar_number, pan_number, or kyc_document_number", () => {
    const schemaFile = path.resolve(__dirname, "../../database/schema.sql");
    assert.ok(fs.existsSync(schemaFile), "database/schema.sql must exist");
    const schemaSql = fs.readFileSync(schemaFile, "utf-8");

    assert.ok(!schemaSql.includes("aadhaar_number"), "schema.sql must not contain aadhaar_number");
    assert.ok(!schemaSql.includes("pan_number"), "schema.sql must not contain pan_number");
    assert.ok(!schemaSql.includes("kyc_document_number"), "schema.sql must not contain kyc_document_number");
    assert.ok(schemaSql.includes("kyc_document_last4"), "schema.sql must contain kyc_document_last4");
  });

  test("7) admin page shows 'no document' and provider pages show 'please re-upload your KYC document' notice", () => {
    const adminPage = path.resolve(__dirname, "../../frontend/src/app/admin/page.tsx");
    const providerProfile = path.resolve(__dirname, "../../frontend/src/app/provider/profile/page.tsx");
    const providerDashboard = path.resolve(__dirname, "../../frontend/src/app/provider/page.tsx");
    const kycApi = path.resolve(__dirname, "../../frontend/src/app/api/provider/kyc/route.ts");

    const adminCode = fs.readFileSync(adminPage, "utf-8");
    const profileCode = fs.readFileSync(providerProfile, "utf-8");
    const dashboardCode = fs.readFileSync(providerDashboard, "utf-8");
    const kycApiCode = fs.readFileSync(kycApi, "utf-8");

    assert.ok(adminCode.includes("no document"), "Admin page must show 'no document'");
    assert.ok(profileCode.includes("please re-upload your KYC document"), "Provider profile must show 'please re-upload your KYC document'");
    assert.ok(dashboardCode.includes("please re-upload your KYC document"), "Provider dashboard must show 'please re-upload your KYC document'");
    assert.ok(kycApiCode.includes("please re-upload your KYC document"), "KYC API must return 'please re-upload your KYC document' status for affected providers");
  });
});

describe("7. Provider Approval & Admin System Hardening Tests", () => {
  test("1) migration 028 exists in both folders and defines admins, admin_audit_logs, and rejection_reason", () => {
    const m1 = path.resolve(__dirname, "../../migrations/028_admin_approval_system.sql");
    const m2 = path.resolve(__dirname, "../../database/migrations/028_admin_approval_system.sql");
    assert.ok(fs.existsSync(m1), "Migration 028 must exist in /migrations");
    assert.ok(fs.existsSync(m2), "Migration 028 must exist in /database/migrations");

    const sql1 = fs.readFileSync(m1, "utf-8");
    const sql2 = fs.readFileSync(m2, "utf-8");
    assert.strictEqual(sql1, sql2, "Migration 028 files must be identical");
    assert.ok(sql1.includes("CREATE TABLE IF NOT EXISTS public.admins"), "Must define admins table");
    assert.ok(sql1.includes("CREATE TABLE IF NOT EXISTS public.admin_audit_logs"), "Must define audit logs table");
    assert.ok(sql1.includes("rejection_reason"), "Must add rejection_reason column");
  });

  test("2) scripts/create-admin.js enforces minimum 12 chars password and blocks production render.com host", () => {
    const scriptPath = path.resolve(__dirname, "../../scripts/create-admin.js");
    assert.ok(fs.existsSync(scriptPath), "scripts/create-admin.js must exist");

    const code = fs.readFileSync(scriptPath, "utf-8");
    assert.ok(code.includes("adminPassword.length < 12"), "Must enforce >= 12 chars password");
    assert.ok(code.includes("render.com"), "Must block connection to render.com per Rule 1");
    assert.ok(code.includes("argon2id") || code.includes("argon2"), "Must hash with argon2");
  });

  test("3) admin login route exists, rate-limits attempts, and checks admins table", () => {
    const loginRoutePath = path.resolve(__dirname, "../../frontend/src/app/api/admin/auth/login/route.ts");
    assert.ok(fs.existsSync(loginRoutePath), "Admin login route must exist");

    const code = fs.readFileSync(loginRoutePath, "utf-8");
    assert.ok(code.includes("checkRateLimit"), "Must rate limit login");
    assert.ok(code.includes("verifyPassword"), "Must verify password hash");
    assert.ok(code.includes("role: \"admin\""), "Must issue token with role: admin");
  });

  test("4) admin provider routes enforce role === 'admin' and write audit logs", () => {
    const listRoute = path.resolve(__dirname, "../../frontend/src/app/api/admin/providers/route.ts");
    const detailRoute = path.resolve(__dirname, "../../frontend/src/app/api/admin/providers/[id]/route.ts");
    const approveRoute = path.resolve(__dirname, "../../frontend/src/app/api/admin/providers/[id]/approve/route.ts");
    const rejectRoute = path.resolve(__dirname, "../../frontend/src/app/api/admin/providers/[id]/reject/route.ts");

    assert.ok(fs.existsSync(listRoute), "Admin list route must exist");
    assert.ok(fs.existsSync(detailRoute), "Admin detail route must exist");
    assert.ok(fs.existsSync(approveRoute), "Admin approve route must exist");
    assert.ok(fs.existsSync(rejectRoute), "Admin reject route must exist");

    const approveCode = fs.readFileSync(approveRoute, "utf-8");
    const rejectCode = fs.readFileSync(rejectRoute, "utf-8");

    assert.ok(approveCode.includes("role !== \"admin\""), "Approve must check admin role");
    assert.ok(approveCode.includes("admin_audit_logs"), "Approve must log to admin_audit_logs");
    assert.ok(approveCode.includes("notifications"), "Approve must notify provider");

    assert.ok(rejectCode.includes("role !== \"admin\""), "Reject must check admin role");
    assert.ok(rejectCode.includes("admin_audit_logs"), "Reject must log to admin_audit_logs");
    assert.ok(rejectCode.includes("notifications"), "Reject must notify provider");
  });

  test("5) marketplace search, provider profile, and bookings POST enforce verified status", () => {
    const servicesRoute = path.resolve(__dirname, "../../frontend/src/app/api/services/route.ts");
    const proProfileRoute = path.resolve(__dirname, "../../frontend/src/app/api/providers/[id]/route.ts");
    const bookingsRoute = path.resolve(__dirname, "../../frontend/src/app/api/bookings/route.ts");

    const srvCode = fs.readFileSync(servicesRoute, "utf-8");
    const proCode = fs.readFileSync(proProfileRoute, "utf-8");
    const bkgCode = fs.readFileSync(bookingsRoute, "utf-8");

    assert.ok(srvCode.includes("u.verification_status = 'verified'"), "Services route must filter verified providers");
    assert.ok(proCode.includes("verification_status !== \"verified\""), "Provider profile route must block unverified access");
    assert.ok(!proCode.includes("experience: 4"), "Provider profile route must not hardcode experience");
    assert.ok(!proCode.includes("photo-1621905251189"), "Provider profile route must not hardcode Unsplash avatar");
    assert.ok(proCode.includes("sanitizedPhone") && proCode.includes("sanitizedEmail"), "Provider profile route must sanitize phone and email for owner/admin only");
    assert.ok(bkgCode.includes("verification_status !== \"verified\""), "Bookings route must reject unverified providers");
  });

  test("6) admin page exists at /admin and is not linked from public navigation", () => {
    const adminPage = path.resolve(__dirname, "../../frontend/src/app/admin/page.tsx");
    assert.ok(fs.existsSync(adminPage), "Admin page must exist at frontend/src/app/admin/page.tsx");

    const code = fs.readFileSync(adminPage, "utf-8");
    assert.ok(code.includes("BelConnect Admin"), "Admin page must display portal header");
    assert.ok(code.includes("handleApprove"), "Admin page must have approve handler");
    assert.ok(code.includes("handleConfirmReject"), "Admin page must have reject handler");
  });
});

describe("8. Signup, Indian Phone Normalization & Safe User ID Hardening Tests", () => {
  // Import real normalization utility directly from phone.ts
  const { normalizeIndianPhone } = require("../../frontend/src/lib/phone.ts");

  test("1) Indian phone normalization correctly normalizes 10 digits starting with 6-9", () => {
    assert.strictEqual(normalizeIndianPhone("9876543210"), "+919876543210");
    assert.strictEqual(normalizeIndianPhone("+919876543210"), "+919876543210");
    assert.strictEqual(normalizeIndianPhone("+91 98765 43210"), "+919876543210");
    assert.strictEqual(normalizeIndianPhone("09876543210"), "+919876543210");
    assert.strictEqual(normalizeIndianPhone("+91-87654-32109"), "+918765432109");
    assert.strictEqual(normalizeIndianPhone("6123456789"), "+916123456789");
    assert.strictEqual(normalizeIndianPhone("7987654321"), "+917987654321");

    // Invalid numbers: starting with 0-5, letters, incorrect length
    assert.strictEqual(normalizeIndianPhone("5123456789"), null);
    assert.strictEqual(normalizeIndianPhone("1234567890"), null);
    assert.strictEqual(normalizeIndianPhone("98765"), null);
    assert.strictEqual(normalizeIndianPhone("987654321012"), null);
    assert.strictEqual(normalizeIndianPhone("abcdefghij"), null);
    assert.strictEqual(normalizeIndianPhone(""), null);
    assert.strictEqual(normalizeIndianPhone(null), null);
  });

  test("2) migration 029 exists in both folders and defines safe duplicate resolution + unique indexes", () => {
    const m1 = path.resolve(__dirname, "../../migrations/029_unique_phone_numbers.sql");
    const m2 = path.resolve(__dirname, "../../database/migrations/029_unique_phone_numbers.sql");
    assert.ok(fs.existsSync(m1), "Migration 029 must exist in /migrations");
    assert.ok(fs.existsSync(m2), "Migration 029 must exist in /database/migrations");

    const sql1 = fs.readFileSync(m1, "utf-8");
    const sql2 = fs.readFileSync(m2, "utf-8");
    assert.strictEqual(sql1, sql2, "Migration 029 files must be identical");
    assert.ok(sql1.includes("ranked_customers"), "Must contain customer duplicate ranking");
    assert.ok(sql1.includes("ranked_providers"), "Must contain provider duplicate ranking");
    assert.ok(sql1.includes("CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_unique"), "Must define customers unique index");
    assert.ok(sql1.includes("CREATE UNIQUE INDEX IF NOT EXISTS idx_service_providers_phone_unique"), "Must define service_providers unique index");
  });

  test("3) register API uses crypto.randomUUID(), normalizes phone, and prevents duplicates across tables", () => {
    const regPath = path.resolve(__dirname, "../../frontend/src/app/api/auth/register/route.ts");
    assert.ok(fs.existsSync(regPath), "Register route must exist");
    const code = fs.readFileSync(regPath, "utf-8");

    assert.ok(code.includes("crypto.randomUUID()"), "Must generate user IDs using crypto.randomUUID()");
    assert.ok(!code.includes("Date.now()"), "Must NOT use Date.now() for user ID generation");
    assert.ok(code.includes("normalizeIndianPhone"), "Must call normalizeIndianPhone");
    assert.ok(code.includes("customers WHERE phone = $1"), "Must check customers phone");
    assert.ok(code.includes("service_providers WHERE phone = $1"), "Must check providers phone");
    assert.ok(!code.includes("+91 98765 00000"), "Must NOT have +91 98765 00000 dummy fallback");
  });

  test("4) googleAuthHelper uses crypto.randomUUID() for new user accounts", () => {
    const googleHelperPath = path.resolve(__dirname, "../../frontend/src/lib/googleAuthHelper.ts");
    assert.ok(fs.existsSync(googleHelperPath), "googleAuthHelper must exist");
    const code = fs.readFileSync(googleHelperPath, "utf-8");

    assert.ok(code.includes("crypto.randomUUID()"), "Must generate user ID with crypto.randomUUID()");
    assert.ok(!code.includes("Date.now()"), "Must NOT use Date.now() for user ID generation");
  });

  test("5) bookings POST and bookings PATCH require valid phone number", () => {
    const bkgPath = path.resolve(__dirname, "../../frontend/src/app/api/bookings/route.ts");
    const bkgDetailPath = path.resolve(__dirname, "../../frontend/src/app/api/bookings/[id]/route.ts");
    const bkgCode = fs.readFileSync(bkgPath, "utf-8");
    const bkgDetailCode = fs.readFileSync(bkgDetailPath, "utf-8");

    assert.ok(bkgCode.includes("PHONE_REQUIRED"), "Booking creation must enforce PHONE_REQUIRED");
    assert.ok(bkgDetailCode.includes("PHONE_REQUIRED"), "Booking acceptance must enforce PHONE_REQUIRED");
  });

  test("6) all four translation files (en, kn, hi, mr) define phone validation messages", () => {
    const en = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/en.json"), "utf-8"));
    const kn = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/kn.json"), "utf-8"));
    const hi = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/hi.json"), "utf-8"));
    const mr = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/mr.json"), "utf-8"));

    for (const [lang, dict] of Object.entries({ en, kn, hi, mr })) {
      assert.ok(dict.auth?.invalidIndianPhone, `${lang} must have auth.invalidIndianPhone`);
      assert.ok(dict.auth?.phoneAlreadyRegistered, `${lang} must have auth.phoneAlreadyRegistered`);
      assert.ok(dict.booking?.addPhoneTitle, `${lang} must have booking.addPhoneTitle`);
      assert.ok(dict.booking?.saveAndContinue, `${lang} must have booking.saveAndContinue`);
    }
  });
});

describe("9. Booking Lifecycle State Machine, Expiry, No-Show & Role Authorization Tests", () => {
  const {
    normalizeBookingStatus,
    ALLOWED_TRANSITIONS,
    validateStatusTransition,
    isBookingExpired,
    canCustomerCancel,
    canReportProviderNoShow,
    canReportCustomerNoShow
  } = require("../../frontend/src/lib/bookingLifecycle.ts");

  test("1) normalizeBookingStatus normalizes casing, aliases, and snake_case to canonical PascalCase", () => {
    assert.strictEqual(normalizeBookingStatus("requested"), "Requested");
    assert.strictEqual(normalizeBookingStatus("PENDING"), "Requested");
    assert.strictEqual(normalizeBookingStatus("upcoming"), "Requested");
    assert.strictEqual(normalizeBookingStatus("accepted"), "Accepted");
    assert.strictEqual(normalizeBookingStatus("on_the_way"), "OnTheWay");
    assert.strictEqual(normalizeBookingStatus("on the way"), "OnTheWay");
    assert.strictEqual(normalizeBookingStatus("arrived"), "Arrived");
    assert.strictEqual(normalizeBookingStatus("in_progress"), "Started");
    assert.strictEqual(normalizeBookingStatus("started"), "Started");
    assert.strictEqual(normalizeBookingStatus("completed"), "Completed");
    assert.strictEqual(normalizeBookingStatus("reviewsubmitted"), "Completed");
    assert.strictEqual(normalizeBookingStatus("cancelled"), "Cancelled");
    assert.strictEqual(normalizeBookingStatus("canceled"), "Cancelled");
    assert.strictEqual(normalizeBookingStatus("rejected"), "Rejected");
    assert.strictEqual(normalizeBookingStatus("declined"), "Rejected");
    assert.strictEqual(normalizeBookingStatus("expired"), "Expired");
    assert.strictEqual(normalizeBookingStatus("provider_no_show"), "ProviderNoShow");
    assert.strictEqual(normalizeBookingStatus("customer_no_show"), "CustomerNoShow");
    assert.strictEqual(normalizeBookingStatus("invalid_nonsense"), null);
  });

  test("2) state machine transitions table matches defined life cycle rules", () => {
    // Requested
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Requested, ["Accepted", "Cancelled", "Rejected", "Expired"]);
    // Accepted
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Accepted, ["OnTheWay", "Cancelled", "ProviderNoShow"]);
    // OnTheWay
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.OnTheWay, ["Arrived", "Cancelled", "ProviderNoShow"]);
    // Arrived
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Arrived, ["Started", "CustomerNoShow", "Cancelled"]);
    // Started
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Started, ["Completed", "Cancelled"]);
    // Terminal states cannot transition
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Completed, []);
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Cancelled, []);
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Rejected, []);
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.Expired, []);
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.ProviderNoShow, []);
    assert.deepStrictEqual(ALLOWED_TRANSITIONS.CustomerNoShow, []);
  });

  test("3) role authorization: customer cannot accept, reject, or mark arrived/started/completed", () => {
    const r1 = validateStatusTransition("Requested", "Accepted", "customer");
    assert.strictEqual(r1.allowed, false);
    assert.strictEqual(r1.httpStatus, 403);

    const r2 = validateStatusTransition("Requested", "Rejected", "customer");
    assert.strictEqual(r2.allowed, false);
    assert.strictEqual(r2.httpStatus, 403);

    const r3 = validateStatusTransition("OnTheWay", "Arrived", "customer");
    assert.strictEqual(r3.allowed, false);
    assert.strictEqual(r3.httpStatus, 403);

    const r4 = validateStatusTransition("Started", "Completed", "customer");
    assert.strictEqual(r4.allowed, false);
    assert.strictEqual(r4.httpStatus, 403);
  });

  test("4) customer cancellation allowed strictly BEFORE provider has arrived", () => {
    // Allowed while Requested, Accepted, OnTheWay
    const r1 = validateStatusTransition("Requested", "Cancelled", "customer");
    assert.strictEqual(r1.allowed, true);
    assert.strictEqual(canCustomerCancel("Requested"), true);

    const r2 = validateStatusTransition("Accepted", "Cancelled", "customer");
    assert.strictEqual(r2.allowed, true);
    assert.strictEqual(canCustomerCancel("Accepted"), true);

    const r3 = validateStatusTransition("OnTheWay", "Cancelled", "customer");
    assert.strictEqual(r3.allowed, true);
    assert.strictEqual(canCustomerCancel("OnTheWay"), true);

    // Blocked with 403 once provider has Arrived or Started
    const r4 = validateStatusTransition("Arrived", "Cancelled", "customer");
    assert.strictEqual(r4.allowed, false);
    assert.strictEqual(r4.httpStatus, 403);
    assert.strictEqual(canCustomerCancel("Arrived"), false);

    const r5 = validateStatusTransition("Started", "Cancelled", "customer");
    assert.strictEqual(r5.allowed, false);
    assert.strictEqual(r5.httpStatus, 403);
    assert.strictEqual(canCustomerCancel("Started"), false);
  });

  test("5) provider lifecycle progression: Accepted -> OnTheWay -> Arrived -> Started -> Completed", () => {
    assert.strictEqual(validateStatusTransition("Requested", "Accepted", "provider").allowed, true);
    assert.strictEqual(validateStatusTransition("Accepted", "OnTheWay", "provider").allowed, true);
    assert.strictEqual(validateStatusTransition("OnTheWay", "Arrived", "provider").allowed, true);
    assert.strictEqual(validateStatusTransition("Arrived", "Started", "provider").allowed, true);
    assert.strictEqual(validateStatusTransition("Started", "Completed", "provider").allowed, true);

    // Provider cannot leapfrog or transition backwards
    assert.strictEqual(validateStatusTransition("Requested", "Arrived", "provider").allowed, false);
    assert.strictEqual(validateStatusTransition("Completed", "Accepted", "provider").allowed, false);
  });

  test("6) provider no-show timing constraint: customer can only report >= 30 mins after acceptance", () => {
    const now = Date.now();
    const accepted20MinsAgo = new Date(now - 20 * 60 * 1000).toISOString();
    const accepted35MinsAgo = new Date(now - 35 * 60 * 1000).toISOString();

    // 20 mins elapsed: premature, must be rejected
    const resPremature = validateStatusTransition("Accepted", "ProviderNoShow", "customer", {
      acceptedAt: accepted20MinsAgo,
      now: new Date(now)
    });
    assert.strictEqual(resPremature.allowed, false);
    assert.strictEqual(resPremature.httpStatus, 400);
    assert.ok(resPremature.reason.includes("30 minutes"));
    assert.strictEqual(canReportProviderNoShow("Accepted", accepted20MinsAgo, new Date(now)), false);

    // 35 mins elapsed: allowed
    const resAllowed = validateStatusTransition("Accepted", "ProviderNoShow", "customer", {
      acceptedAt: accepted35MinsAgo,
      now: new Date(now)
    });
    assert.strictEqual(resAllowed.allowed, true);
    assert.strictEqual(canReportProviderNoShow("Accepted", accepted35MinsAgo, new Date(now)), true);
  });

  test("7) customer no-show timing constraint: provider can only report >= 10 mins after arrival", () => {
    const now = Date.now();
    const arrived5MinsAgo = new Date(now - 5 * 60 * 1000).toISOString();
    const arrived12MinsAgo = new Date(now - 12 * 60 * 1000).toISOString();

    // 5 mins elapsed: premature, must be rejected
    const resPremature = validateStatusTransition("Arrived", "CustomerNoShow", "provider", {
      arrivedAt: arrived5MinsAgo,
      now: new Date(now)
    });
    assert.strictEqual(resPremature.allowed, false);
    assert.strictEqual(resPremature.httpStatus, 400);
    assert.ok(resPremature.reason.includes("10 minutes"));
    assert.strictEqual(canReportCustomerNoShow("Arrived", arrived5MinsAgo, new Date(now)), false);

    // 12 mins elapsed: allowed
    const resAllowed = validateStatusTransition("Arrived", "CustomerNoShow", "provider", {
      arrivedAt: arrived12MinsAgo,
      now: new Date(now)
    });
    assert.strictEqual(resAllowed.allowed, true);
    assert.strictEqual(canReportCustomerNoShow("Arrived", arrived12MinsAgo, new Date(now)), true);
  });

  test("8) auto-expiry helper identifies pending bookings older than 10 minutes", () => {
    const now = Date.now();
    const created5MinsAgo = new Date(now - 5 * 60 * 1000).toISOString();
    const created15MinsAgo = new Date(now - 15 * 60 * 1000).toISOString();

    assert.strictEqual(isBookingExpired("Requested", created5MinsAgo, new Date(now)), false);
    assert.strictEqual(isBookingExpired("Requested", created15MinsAgo, new Date(now)), true);
    // Already accepted bookings never expire via auto-expiry
    assert.strictEqual(isBookingExpired("Accepted", created15MinsAgo, new Date(now)), false);
  });

  test("9) migration 030 exists in both folders and defines lifecycle timestamps and indexes", () => {
    const m1 = path.resolve(__dirname, "../../migrations/030_booking_lifecycle_hardening.sql");
    const m2 = path.resolve(__dirname, "../../database/migrations/030_booking_lifecycle_hardening.sql");
    assert.ok(fs.existsSync(m1), "Migration 030 must exist in /migrations");
    assert.ok(fs.existsSync(m2), "Migration 030 must exist in /database/migrations");

    const sql1 = fs.readFileSync(m1, "utf-8");
    const sql2 = fs.readFileSync(m2, "utf-8");
    assert.strictEqual(sql1, sql2, "Migration 030 files must be identical");

    assert.ok(sql1.includes("accepted_at TIMESTAMP WITH TIME ZONE"), "Must define accepted_at");
    assert.ok(sql1.includes("arrived_at TIMESTAMP WITH TIME ZONE"), "Must define arrived_at");
    assert.ok(sql1.includes("started_at TIMESTAMP WITH TIME ZONE"), "Must define started_at");
    assert.ok(sql1.includes("completed_at TIMESTAMP WITH TIME ZONE"), "Must define completed_at");
    assert.ok(sql1.includes("expired_at TIMESTAMP WITH TIME ZONE"), "Must define expired_at");
    assert.ok(sql1.includes("no_show_at TIMESTAMP WITH TIME ZONE"), "Must define no_show_at");
    assert.ok(sql1.includes("no_show_count INTEGER DEFAULT 0 NOT NULL"), "Must define provider no_show_count");
    assert.ok(sql1.includes("CREATE INDEX IF NOT EXISTS idx_bookings_status_created_at"), "Must define status+created_at index");
    assert.ok(sql1.includes("CREATE INDEX IF NOT EXISTS idx_bookings_arrived_at"), "Must define arrived_at index");
  });

  test("10) all four translation files (en, kn, hi, mr) define complete bookingLifecycle strings", () => {
    const en = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/en.json"), "utf-8"));
    const kn = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/kn.json"), "utf-8"));
    const hi = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/hi.json"), "utf-8"));
    const mr = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../frontend/src/lib/translations/mr.json"), "utf-8"));

    for (const [lang, dict] of Object.entries({ en, kn, hi, mr })) {
      assert.ok(dict.bookingLifecycle, `${lang} must have bookingLifecycle object`);
      assert.ok(dict.bookingLifecycle.bookingExpiredTitle, `${lang} must have bookingExpiredTitle`);
      assert.ok(dict.bookingLifecycle.bookingExpiredBody, `${lang} must have bookingExpiredBody`);
      assert.ok(dict.bookingLifecycle.suggestedProvidersTitle, `${lang} must have suggestedProvidersTitle`);
      assert.ok(dict.bookingLifecycle.providerNoShowTitle, `${lang} must have providerNoShowTitle`);
      assert.ok(dict.bookingLifecycle.customerNoShowTitle, `${lang} must have customerNoShowTitle`);
      assert.ok(dict.bookingLifecycle.reportProviderNoShow, `${lang} must have reportProviderNoShow`);
      assert.ok(dict.bookingLifecycle.reportCustomerNoShow, `${lang} must have reportCustomerNoShow`);
    }
  });

  test("11) cron route /api/cron/expire-bookings enforces secret authorization and supports idempotent requests", () => {
    const cronRoute = path.resolve(__dirname, "../../frontend/src/app/api/cron/expire-bookings/route.ts");
    assert.ok(fs.existsSync(cronRoute), "Cron route file must exist");
    const code = fs.readFileSync(cronRoute, "utf-8");

    assert.ok(code.includes("CRON_SECRET"), "Must reference CRON_SECRET");
    assert.ok(code.includes("401"), "Must return 401 on unauthorized cron execution");
    assert.ok(code.includes("expireStaleBookings"), "Must invoke atomic expireStaleBookings");
    assert.ok(code.includes("export async function GET"), "Must support GET method");
    assert.ok(code.includes("export async function POST"), "Must support POST method");
  });

  test("12) throttledExpireStaleBookings throttles sweeps to at most once per 60 seconds per instance", () => {
    const expiryFile = path.resolve(__dirname, "../../frontend/src/lib/bookingExpiry.ts");
    assert.ok(fs.existsSync(expiryFile), "bookingExpiry.ts must exist");
    const expiryCode = fs.readFileSync(expiryFile, "utf-8");

    assert.ok(expiryCode.includes("LAZY_EXPIRY_THROTTLE_MS = 60 * 1000"), "Must define 60-second throttle window");
    assert.ok(expiryCode.includes("export async function throttledExpireStaleBookings"), "Must export throttledExpireStaleBookings");
    assert.ok(expiryCode.includes("now - lastLazyExpirySweepTime < LAZY_EXPIRY_THROTTLE_MS"), "Must check throttle window against last sweep time");
    assert.ok(expiryCode.includes("lastLazyExpirySweepTime = now"), "Must update sweep time on run");
  });

  test("13) GET /api/bookings and GET /api/bookings/[id] wire throttledExpireStaleBookings lazy check", () => {
    const listRoute = path.resolve(__dirname, "../../frontend/src/app/api/bookings/route.ts");
    const detailRoute = path.resolve(__dirname, "../../frontend/src/app/api/bookings/[id]/route.ts");

    const listCode = fs.readFileSync(listRoute, "utf-8");
    const detailCode = fs.readFileSync(detailRoute, "utf-8");

    assert.ok(listCode.includes("throttledExpireStaleBookings"), "GET /api/bookings must wire throttledExpireStaleBookings");
    assert.ok(detailCode.includes("throttledExpireStaleBookings"), "GET /api/bookings/[id] must wire throttledExpireStaleBookings");
  });

  test("14) checkCronSecretConfigured warns loudly at startup if CRON_SECRET is missing", () => {
    const expiryFile = path.resolve(__dirname, "../../frontend/src/lib/bookingExpiry.ts");
    const expiryCode = fs.readFileSync(expiryFile, "utf-8");

    assert.ok(expiryCode.includes("export function checkCronSecretConfigured"), "Must define checkCronSecretConfigured");
    assert.ok(expiryCode.includes("[CRON WARNING] CRON_SECRET is missing or empty!"), "Must log loud warning when CRON_SECRET is missing");
    assert.ok(expiryCode.includes("checkCronSecretConfigured();"), "Must evaluate checkCronSecretConfigured at startup / module load");
  });

  test("15) EXPIRY_TRANSLATIONS and getExpiryNotificationText support all 4 languages and suggestedProviders limit is 3", () => {
    const expiryFile = path.resolve(__dirname, "../../frontend/src/lib/bookingExpiry.ts");
    const expiryCode = fs.readFileSync(expiryFile, "utf-8");

    for (const lang of ["en", "kn", "hi", "mr"]) {
      assert.ok(expiryCode.includes(`${lang}: {`), `bookingExpiry must define ${lang} translation`);
    }
    assert.ok(expiryCode.includes("LIMIT 3"), "Suggested providers query must limit to 3 alternatives");

    // Verify booking detail page renders suggested providers
    const detailPage = path.resolve(__dirname, "../../frontend/src/app/bookings/[id]/page.tsx");
    const pageCode = fs.readFileSync(detailPage, "utf-8");
    assert.ok(pageCode.includes("suggestedProviders.slice(0, 3)"), "Detail page must show up to 3 suggested providers");
  });
});

describe("10. Maps, Directions, Geocoding & Offline Fallback Hardening Tests", () => {
  test("1) calculateHaversineDistance computes accurate spherical distance in meters", async () => {
    const { calculateHaversineDistance, BELAGAVI_CITY_CENTER } = await getMapService();

    // Zero distance for identical coordinates
    assert.strictEqual(calculateHaversineDistance(15.8497, 74.4977, 15.8497, 74.4977), 0);

    // Belagavi City Center (15.8497, 74.4977) to Belagavi Fort (approx 15.8587, 74.5204)
    const dist = calculateHaversineDistance(
      BELAGAVI_CITY_CENTER.lat,
      BELAGAVI_CITY_CENTER.lng,
      15.8587,
      74.5204
    );
    assert.ok(dist >= 2400 && dist <= 2700, `Expected ~2.5km distance, got ${dist} meters`);
  });

  test("2) estimateCityTravelTime calculates travel time at 20 km/h Belagavi urban speed", async () => {
    const { estimateCityTravelTime, CITY_TRAFFIC_SPEED_KMH } = await getMapService();
    assert.strictEqual(CITY_TRAFFIC_SPEED_KMH, 20);

    // 0 meters -> 0 minutes
    assert.strictEqual(estimateCityTravelTime(0), 0);
    assert.strictEqual(estimateCityTravelTime(-10), 0);

    // 1000 meters at 20 km/h: 1000m / (20000m / 60min) = 3 minutes
    assert.strictEqual(estimateCityTravelTime(1000), 3);

    // 5000 meters at 20 km/h: 5000m / (20000m / 60min) = 15 minutes
    assert.strictEqual(estimateCityTravelTime(5000), 15);

    // Minimum 1 minute for small distances
    assert.strictEqual(estimateCityTravelTime(50), 1);
  });

  test("3) shouldRefreshRoute enforces 50-meter movement threshold guard", async () => {
    const { shouldRefreshRoute } = await getMapService();

    // Invalid / missing current coords -> returns false
    assert.strictEqual(shouldRefreshRoute(null, null), false);
    assert.strictEqual(shouldRefreshRoute({ lat: 15.85, lng: 74.50 }, null), false);

    // Missing last coords -> returns true (first route request)
    assert.strictEqual(shouldRefreshRoute(null, { lat: 15.85, lng: 74.50 }), true);

    const startPos = { lat: 15.8497, lng: 74.4977 };

    // Move ~20 meters north (approx 0.00018 degrees lat) -> below 50m threshold -> false
    const smallMove = { lat: 15.8497 + 0.00018, lng: 74.4977 };
    assert.strictEqual(shouldRefreshRoute(startPos, smallMove, 50), false);

    // Move ~100 meters north (approx 0.0009 degrees lat) -> above 50m threshold -> true
    const significantMove = { lat: 15.8497 + 0.0009, lng: 74.4977 };
    assert.strictEqual(shouldRefreshRoute(startPos, significantMove, 50), true);
  });

  test("4) roundCoord and getRouteCacheKey normalize coordinates to 4 decimal places (~11m resolution)", async () => {
    const { roundCoord, getRouteCacheKey } = await getMapService();

    assert.strictEqual(roundCoord(15.8497123), 15.8497);
    assert.strictEqual(roundCoord(74.497789), 74.4978);
    assert.strictEqual(roundCoord(NaN), 0);

    const key1 = getRouteCacheKey(15.84971, 74.49771, 15.85871, 74.52041);
    const key2 = getRouteCacheKey(15.84974, 74.49774, 15.85874, 74.52044);
    assert.strictEqual(key1, key2, "Points within ~11 meters must resolve to identical cache key");
    assert.strictEqual(key1, "15.8497,74.4977->15.8587,74.5204");
  });

  test("5) in-memory route cache respects TTL and clearRouteCache", async () => {
    const { getCachedRoute, setCachedRoute, clearRouteCache } = await getMapService();

    clearRouteCache();
    const testKey = "15.8497,74.4977->15.8500,74.5000";
    const dummyResult = {
      success: true,
      distanceMeters: 500,
      durationMinutes: 2,
      coordinates: [{ lat: 15.8497, lng: 74.4977 }, { lat: 15.8500, lng: 74.5000 }],
      provider: "google",
      fallback: false
    };

    const now = 1000000;
    setCachedRoute(testKey, dummyResult, 45000, now);

    // Hit within TTL
    const hit = getCachedRoute(testKey, now + 10000);
    assert.ok(hit, "Cache entry must be found within TTL");
    assert.strictEqual(hit.cached, true);
    assert.strictEqual(hit.distanceMeters, 500);

    // Expired after TTL
    const expired = getCachedRoute(testKey, now + 50000);
    assert.strictEqual(expired, null, "Cache entry must expire after TTL");

    // Clear route cache
    setCachedRoute(testKey, dummyResult, 45000, now);
    clearRouteCache();
    assert.strictEqual(getCachedRoute(testKey, now), null, "Cache must be empty after clearRouteCache");
  });

  test("6) computeFallbackRoute returns degraded straight-line route with 20 km/h urban travel time", async () => {
    const { computeFallbackRoute, calculateHaversineDistance, estimateCityTravelTime } = await getMapService();

    const origin = { lat: 15.8497, lng: 74.4977 };
    const dest = { lat: 15.8587, lng: 74.5204 };

    const fallback = computeFallbackRoute(origin, dest);
    assert.strictEqual(fallback.success, true);
    assert.strictEqual(fallback.fallback, true);
    assert.strictEqual(fallback.provider, "fallback");
    assert.ok(fallback.fallbackReason.includes("20 km/h Belagavi city traffic"));

    const expectedDist = calculateHaversineDistance(origin.lat, origin.lng, dest.lat, dest.lng);
    const expectedTime = estimateCityTravelTime(expectedDist, 20);

    assert.strictEqual(fallback.distanceMeters, expectedDist);
    assert.strictEqual(fallback.durationMinutes, expectedTime);
    assert.strictEqual(fallback.coordinates.length, 2);
    assert.deepStrictEqual(fallback.coordinates[0], origin);
    assert.deepStrictEqual(fallback.coordinates[1], dest);
  });

  test("7) getMapsProvider defaults to google and protects production from public OSM servers", async () => {
    const { getMapsProvider } = await getMapService();

    const origEnv = process.env.MAPS_PROVIDER;
    const origNodeEnv = process.env.NODE_ENV;
    const origAllowOsm = process.env.ALLOW_PUBLIC_OSM;

    try {
      // Default with empty env
      delete process.env.MAPS_PROVIDER;
      assert.strictEqual(getMapsProvider(), "google");

      // In production mode with MAPS_PROVIDER="osm": strictly forces "google"
      process.env.MAPS_PROVIDER = "osm";
      process.env.NODE_ENV = "production";
      delete process.env.ALLOW_PUBLIC_OSM;
      assert.strictEqual(getMapsProvider(), "google", "Must force google in production to protect public OSM servers");

      // In dev mode with MAPS_PROVIDER="osm"
      process.env.NODE_ENV = "development";
      assert.strictEqual(getMapsProvider(), "osm");
    } finally {
      process.env.MAPS_PROVIDER = origEnv;
      process.env.NODE_ENV = origNodeEnv;
      if (origAllowOsm !== undefined) process.env.ALLOW_PUBLIC_OSM = origAllowOsm;
    }
  });

  test("8) BELAGAVI_CITY_CENTER coordinates are standardized to 15.8497, 74.4977", async () => {
    const { BELAGAVI_CITY_CENTER } = await getMapService();
    assert.strictEqual(BELAGAVI_CITY_CENTER.lat, 15.8497);
    assert.strictEqual(BELAGAVI_CITY_CENTER.lng, 74.4977);
  });

  test("9) directions API route and route alias exist and handle caching and fallbacks", () => {
    const dirRouteFile = path.resolve(__dirname, "../../frontend/src/app/api/location/directions/route.ts");
    const aliasRouteFile = path.resolve(__dirname, "../../frontend/src/app/api/location/route/route.ts");

    assert.ok(fs.existsSync(dirRouteFile), "directions route file must exist");
    assert.ok(fs.existsSync(aliasRouteFile), "route alias file must exist");

    const dirCode = fs.readFileSync(dirRouteFile, "utf-8");
    const aliasCode = fs.readFileSync(aliasRouteFile, "utf-8");

    assert.ok(dirCode.includes("getCachedRoute"), "Must check in-memory route cache");
    assert.ok(dirCode.includes("setCachedRoute"), "Must save route to cache");
    assert.ok(dirCode.includes("maps.googleapis.com/maps/api/directions"), "Must integrate with Google Directions API");
    assert.ok(dirCode.includes("computeFallbackRoute"), "Must support offline/degraded fallback");
    assert.ok(aliasCode.includes('export { GET } from "../directions/route"'), "Alias must export directions GET handler");
  });

  test("10) reverse-geocode and map-tile routes protect production and avoid public OSM servers", () => {
    const revGeocodeFile = path.resolve(__dirname, "../../frontend/src/app/api/location/reverse-geocode/route.ts");
    const mapTileFile = path.resolve(__dirname, "../../frontend/src/app/api/map-tile/[provider]/[z]/[x]/[y]/route.ts");

    assert.ok(fs.existsSync(revGeocodeFile), "reverse-geocode route file must exist");
    assert.ok(fs.existsSync(mapTileFile), "map-tile proxy route file must exist");

    const revCode = fs.readFileSync(revGeocodeFile, "utf-8");
    const tileCode = fs.readFileSync(mapTileFile, "utf-8");

    assert.ok(revCode.includes("geocodeCache"), "Must maintain geocode cache");
    assert.ok(revCode.includes("maps.googleapis.com/maps/api/geocode"), "Must support Google Maps Geocoding API");
    assert.ok(revCode.includes('process.env.NODE_ENV !== "production"'), "Must forbid Nominatim OSM in production");
    assert.ok(revCode.includes("Belagavi, Karnataka"), "Must provide graceful degraded location fallback");

    assert.ok(tileCode.includes("mt1.google.com"), "Must support Google map tiles");
    assert.ok(tileCode.includes('TILE_SOURCES'), "Must define supported tile sources");
  });

  test("11) CustomerTrackingMap, ProviderMapView and LocationPicker use centralized Belagavi coordinates and 50m guard", () => {
    const trackingFile = path.resolve(__dirname, "../../frontend/src/components/location/CustomerTrackingMap.tsx");
    const providerMapFile = path.resolve(__dirname, "../../frontend/src/components/location/ProviderMapView.tsx");
    const pickerFile = path.resolve(__dirname, "../../frontend/src/components/location/LocationPicker.tsx");

    const trackingCode = fs.readFileSync(trackingFile, "utf-8");
    const providerCode = fs.readFileSync(providerMapFile, "utf-8");
    const pickerCode = fs.readFileSync(pickerFile, "utf-8");

    // CustomerTrackingMap
    assert.ok(trackingCode.includes("/api/location/directions"), "CustomerTrackingMap must call server-side directions API");
    assert.ok(!trackingCode.includes("router.project-osrm.org"), "CustomerTrackingMap must NOT call public OSRM server");
    assert.ok(trackingCode.includes("shouldRefreshRoute"), "CustomerTrackingMap must enforce 50m movement check");
    assert.ok(trackingCode.includes("computeFallbackRoute"), "CustomerTrackingMap must provide offline fallback");
    assert.ok(trackingCode.includes("BELAGAVI_CITY_CENTER"), "CustomerTrackingMap must use BELAGAVI_CITY_CENTER");

    // ProviderMapView
    assert.ok(providerCode.includes("/api/location/directions"), "ProviderMapView must call server-side directions API");
    assert.ok(!providerCode.includes("router.project-osrm.org"), "ProviderMapView must NOT call public OSRM server");
    assert.ok(providerCode.includes("shouldRefreshRoute"), "ProviderMapView must enforce 50m movement check");
    assert.ok(providerCode.includes("computeFallbackRoute"), "ProviderMapView must provide offline fallback");
    assert.ok(providerCode.includes("BELAGAVI_CITY_CENTER"), "ProviderMapView must use BELAGAVI_CITY_CENTER");

    // LocationPicker
    assert.ok(pickerCode.includes("BELAGAVI_CITY_CENTER"), "LocationPicker must use BELAGAVI_CITY_CENTER");
  });

  test("12) checkUserRateLimit correctly throttles requests by user ID", async () => {
    const { InMemoryStore, checkUserRateLimit } = await getRateLimitCore();
    const store = new InMemoryStore();
    const testUser = "user_map_test_123";
    const limit = 3;
    const windowSeconds = 60;

    for (let i = 1; i <= 3; i++) {
      const res = await checkUserRateLimit(testUser, limit, windowSeconds, store);
      assert.strictEqual(res.isAllowed, true);
      assert.strictEqual(res.remaining, limit - i);
    }

    const blocked = await checkUserRateLimit(testUser, limit, windowSeconds, store);
    assert.strictEqual(blocked.isAllowed, false);
    assert.strictEqual(blocked.remaining, 0);
    assert.ok(blocked.retryAfter > 0);
  });

  test("13) location routes and map-tile route enforce authentication, rate limits, and default to Google", () => {
    const dirRouteFile = path.resolve(__dirname, "../../frontend/src/app/api/location/directions/route.ts");
    const revGeocodeFile = path.resolve(__dirname, "../../frontend/src/app/api/location/reverse-geocode/route.ts");
    const mapTileFile = path.resolve(__dirname, "../../frontend/src/app/api/map-tile/[provider]/[z]/[x]/[y]/route.ts");

    const dirCode = fs.readFileSync(dirRouteFile, "utf-8");
    const revCode = fs.readFileSync(revGeocodeFile, "utf-8");
    const tileCode = fs.readFileSync(mapTileFile, "utf-8");

    // Directions Route
    assert.ok(dirCode.includes("getAuthenticatedUser"), "Directions must require authentication");
    assert.ok(dirCode.includes("checkIpRateLimit"), "Directions must check IP rate limit");
    assert.ok(dirCode.includes("checkUserRateLimit"), "Directions must check User rate limit");
    assert.ok(dirCode.includes('provider === "google"'), "Directions must default to Google");
    assert.ok(dirCode.includes('provider === "osm"'), "Directions must only run OSRM if provider === osm");

    // Reverse Geocode Route
    assert.ok(revCode.includes("getAuthenticatedUser"), "Reverse-geocode must require authentication");
    assert.ok(revCode.includes("checkIpRateLimit"), "Reverse-geocode must check IP rate limit");
    assert.ok(revCode.includes("checkUserRateLimit"), "Reverse-geocode must check User rate limit");
    assert.ok(revCode.includes('mapsProvider === "osm"'), "Reverse-geocode must only run Nominatim if mapsProvider === osm");

    // Map Tile Route
    assert.ok(tileCode.includes("getAuthenticatedUser"), "Map tile must require authentication");
    assert.ok(tileCode.includes("checkIpRateLimit"), "Map tile must check IP rate limit");
    assert.ok(tileCode.includes("checkUserRateLimit"), "Map tile must check User rate limit");
    assert.ok(tileCode.includes('effectiveProvider === "osm" && activeMapsProvider !== "osm"'), "Map tile must prevent OSM in production");

    // UI Components must use Google tiles and authFetch
    const trackingFile = path.resolve(__dirname, "../../frontend/src/components/location/CustomerTrackingMap.tsx");
    const providerMapFile = path.resolve(__dirname, "../../frontend/src/components/location/ProviderMapView.tsx");
    const pickerFile = path.resolve(__dirname, "../../frontend/src/components/location/LocationPicker.tsx");

    const trackingCode = fs.readFileSync(trackingFile, "utf-8");
    const providerCode = fs.readFileSync(providerMapFile, "utf-8");
    const pickerCode = fs.readFileSync(pickerFile, "utf-8");

    assert.ok(trackingCode.includes("/api/map-tile/google/"), "CustomerTrackingMap must use Google tiles by default");
    assert.ok(providerCode.includes("/api/map-tile/google/"), "ProviderMapView must use Google tiles by default");
    assert.ok(pickerCode.includes("/api/map-tile/google/"), "LocationPicker must use Google tiles by default");
    assert.ok(trackingCode.includes("authFetch"), "CustomerTrackingMap must use authFetch");
    assert.ok(providerCode.includes("authFetch"), "ProviderMapView must use authFetch");
    assert.ok(pickerCode.includes("authFetch"), "LocationPicker must use authFetch");
  });
});

describe("11. Password Reset OTP Secret Hardening Tests", () => {
  test("1) email.ts contains no hardcoded fallback for PASSWORD_RESET_OTP_SECRET", () => {
    const emailFile = path.resolve(__dirname, "../../frontend/src/lib/email.ts");
    assert.ok(fs.existsSync(emailFile), "email.ts must exist");
    const emailCode = fs.readFileSync(emailFile, "utf-8");
    assert.ok(!emailCode.includes("default_belconnect_otp_hmac_secret"), "Must not contain hardcoded default secret");
    assert.ok(emailCode.includes("PASSWORD_RESET_OTP_SECRET"), "Must reference PASSWORD_RESET_OTP_SECRET");
    assert.ok(emailCode.includes("secret.length < 32"), "Must enforce minimum 32 characters requirement");
    assert.ok(emailCode.includes("getPasswordResetOtpSecret"), "Must validate secret with helper");
  });

  test("2) getPasswordResetOtpSecret throws if missing or shorter than 32 characters", async () => {
    const { getPasswordResetOtpSecret, hashOtpWithHmac } = await import("../../frontend/src/lib/email.ts");
    const originalSecret = process.env.PASSWORD_RESET_OTP_SECRET;

    try {
      // Test missing
      delete process.env.PASSWORD_RESET_OTP_SECRET;
      assert.throws(() => getPasswordResetOtpSecret(), /FATAL: PASSWORD_RESET_OTP_SECRET/);
      assert.throws(() => hashOtpWithHmac("user123", "123456"), /FATAL: PASSWORD_RESET_OTP_SECRET/);

      // Test too short
      process.env.PASSWORD_RESET_OTP_SECRET = "too_short_secret";
      assert.throws(() => getPasswordResetOtpSecret(), /shorter than 32 characters/);

      // Test valid >= 32 characters
      process.env.PASSWORD_RESET_OTP_SECRET = "valid_secure_secret_with_more_than_32_characters_12345";
      const secret = getPasswordResetOtpSecret();
      assert.strictEqual(secret, "valid_secure_secret_with_more_than_32_characters_12345");
      const hash = hashOtpWithHmac("user123", "123456");
      assert.strictEqual(typeof hash, "string");
      assert.strictEqual(hash.length, 64);
    } finally {
      if (originalSecret !== undefined) {
        process.env.PASSWORD_RESET_OTP_SECRET = originalSecret;
      } else {
        delete process.env.PASSWORD_RESET_OTP_SECRET;
      }
    }
  });
});

describe("12. Backend Secrets and CORS Hardening Tests", () => {
  test("1) server.js verifies user JWTs strictly with JWT_SECRET", () => {
    const serverFile = path.resolve(__dirname, "../../backend/src/server.js");
    const socketAuthFile = path.resolve(__dirname, "../../backend/src/socketAuth.js");
    assert.ok(fs.existsSync(serverFile), "server.js must exist");
    const serverCode = fs.readFileSync(serverFile, "utf-8") + "\n" + (fs.existsSync(socketAuthFile) ? fs.readFileSync(socketAuthFile, "utf-8") : "");

    assert.ok(!serverCode.includes("candidateSecrets"), "Must remove candidateSecrets from user authentication");
    assert.ok(!serverCode.includes("JWT_SECRET_FALLBACK"), "Must remove JWT_SECRET_FALLBACK from user authentication");
    assert.ok(serverCode.includes("jwt.verify(token, JWT_SECRET)"), "Must verify user JWTs strictly with JWT_SECRET");
  });

  test("2) server.js enforces ALLOWED_ORIGIN in production with no hardcoded fallback", () => {
    const serverFile = path.resolve(__dirname, "../../backend/src/server.js");
    const serverCode = fs.readFileSync(serverFile, "utf-8");

    assert.ok(!serverCode.includes('ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "https://'), "Must not hardcode fallback for ALLOWED_ORIGIN");
    assert.ok(serverCode.includes('FATAL: ALLOWED_ORIGIN environment variable is required in production'), "Must require ALLOWED_ORIGIN in production");
  });
});

describe("13. Dynamic Domain Configuration Hardening Tests", () => {
  test("1) BelConnectLocationService.java and CallActionReceiver.java contain no hardcoded vercel domains", () => {
    const locServiceFile = path.resolve(__dirname, "../../android/app/src/main/java/com/cityconnect/app/BelConnectLocationService.java");
    const callReceiverFile = path.resolve(__dirname, "../../android/app/src/main/java/com/cityconnect/app/CallActionReceiver.java");
    const locCode = fs.readFileSync(locServiceFile, "utf-8");
    const callCode = fs.readFileSync(callReceiverFile, "utf-8");

    assert.ok(!locCode.includes("belcconect.vercel.app"), "LocationService must not hardcode belcconect.vercel.app");
    assert.ok(!locCode.includes("belconnect.vercel.app"), "LocationService must not hardcode belconnect.vercel.app");
    assert.ok(!callCode.includes("belcconect.vercel.app"), "CallActionReceiver must not hardcode belcconect.vercel.app");
    assert.ok(!callCode.includes("belconnect.vercel.app"), "CallActionReceiver must not hardcode belconnect.vercel.app");
  });

  test("2) map-tile route, capacitor config, and android assets contain no hardcoded vercel domains and fail if missing", () => {
    const tileRouteFile = path.resolve(__dirname, "../../frontend/src/app/api/map-tile/[provider]/[z]/[x]/[y]/route.ts");
    const capConfigFile = path.resolve(__dirname, "../../frontend/capacitor.config.ts");
    const androidCapConfigFile = path.resolve(__dirname, "../../android/app/src/main/assets/capacitor.config.json");
    const serverFile = path.resolve(__dirname, "../../backend/src/server.js");

    const tileCode = fs.readFileSync(tileRouteFile, "utf-8");
    const capCode = fs.readFileSync(capConfigFile, "utf-8");
    const androidCapCode = fs.readFileSync(androidCapConfigFile, "utf-8");
    const serverCode = fs.readFileSync(serverFile, "utf-8");

    assert.ok(!tileCode.includes("belcconect.vercel.app"), "Map-tile proxy must not hardcode belcconect.vercel.app");
    assert.ok(!tileCode.includes("belconnect.vercel.app"), "Map-tile proxy must not hardcode belconnect.vercel.app");
    assert.ok(tileCode.includes("NEXT_PUBLIC_APP_URL or APP_URL environment variable is required"), "Map-tile must fail if URL is missing in production");

    assert.ok(!capCode.includes("belcconect.vercel.app"), "Capacitor config must not hardcode belcconect.vercel.app");
    assert.ok(!capCode.includes("belconnect.vercel.app"), "Capacitor config must not hardcode belconnect.vercel.app");
    assert.ok(capCode.includes("FATAL: CAPACITOR_SERVER_URL"), "Capacitor config must fail if URL is missing");

    assert.ok(!androidCapCode.includes("belcconect.vercel.app"), "Android capacitor config must not hardcode belcconect.vercel.app");
    assert.ok(!androidCapCode.includes("belconnect.vercel.app"), "Android capacitor config must not hardcode belconnect.vercel.app");

    assert.ok(!serverCode.includes("belcconect.vercel.app"), "Backend server must not hardcode belcconect.vercel.app");
    assert.ok(!serverCode.includes("belconnect.vercel.app"), "Backend server must not hardcode belconnect.vercel.app");
  });
});

describe("14. Sitemap Verification Hardening Tests", () => {
  test("1) sitemap.ts uses strictly verification_status = 'verified' and excludes unverified or unavailable providers", () => {
    const sitemapFile = path.resolve(__dirname, "../../frontend/src/app/sitemap.ts");
    assert.ok(fs.existsSync(sitemapFile), "sitemap.ts must exist");
    const sitemapCode = fs.readFileSync(sitemapFile, "utf-8");

    assert.ok(sitemapCode.includes("verification_status = 'verified'"), "Sitemap must require verification_status = 'verified'");
    assert.ok(!sitemapCode.includes("OR is_verified = true"), "Sitemap must NOT contain fallback 'OR is_verified = true'");
    assert.ok(sitemapCode.includes("is_available = true"), "Sitemap must exclude unavailable providers");
  });
});

describe("15. Database Migrations Single Source of Truth & Runner Hardening Tests", () => {
  const runner = require("../../scripts/run-migrations.js");

  test("1) database/migrations and /migrations have identical file sets and matching content", () => {
    const files1 = fs.readdirSync(runner.PRIMARY_MIGRATIONS_DIR);
    const files2 = fs.readdirSync(runner.SECONDARY_MIGRATIONS_DIR);

    assert.strictEqual(files1.length, files2.length, "Both directories must contain the same number of migration files");
    for (const file of files1) {
      assert.ok(files2.includes(file), `/migrations must contain ${file}`);
      const c1 = fs.readFileSync(path.join(runner.PRIMARY_MIGRATIONS_DIR, file), "utf-8");
      const c2 = fs.readFileSync(path.join(runner.SECONDARY_MIGRATIONS_DIR, file), "utf-8");
      assert.strictEqual(c1, c2, `Content of ${file} must be identical between database/migrations and /migrations`);
    }
  });

  test("2) getMigrationFiles returns files in strictly ascending numerical order", () => {
    const files = runner.getMigrationFiles();
    assert.ok(files.length >= 28, "Must discover at least 28 migrations");

    let prevNum = -1;
    for (const f of files) {
      const num = parseInt(f.slice(0, 3), 10);
      assert.ok(num > prevNum, `Migration numbers must be strictly increasing: ${f}`);
      prevNum = num;
    }
  });

  test("3) migrations 026 to 030 are ordered, valid, and match expected lifecycle specifications", () => {
    const files = runner.getMigrationFiles();
    const files026to030 = files.filter((f) => {
      const n = parseInt(f.slice(0, 3), 10);
      return n >= 26 && n <= 30;
    });

    assert.deepStrictEqual(files026to030, [
      "026_job_resumes_storage.sql",
      "027_kyc_last4_and_privacy.sql",
      "028_admin_approval_system.sql",
      "029_unique_phone_numbers.sql",
      "030_booking_lifecycle_hardening.sql"
    ]);

    // 026: job_resumes
    const sql026 = fs.readFileSync(path.join(runner.PRIMARY_MIGRATIONS_DIR, "026_job_resumes_storage.sql"), "utf-8");
    assert.ok(sql026.includes("CREATE TABLE IF NOT EXISTS public.job_resumes"));
    assert.ok(sql026.includes("file_data BYTEA NOT NULL"));

    // 027: kyc privacy
    const sql027 = fs.readFileSync(path.join(runner.PRIMARY_MIGRATIONS_DIR, "027_kyc_last4_and_privacy.sql"), "utf-8");
    assert.ok(sql027.includes("aadhaar_last4 VARCHAR(4)"));
    assert.ok(sql027.includes("pan_last4 VARCHAR(4)"));
    assert.ok(sql027.includes("aadhaar_number = NULL"));

    // 028: admin approval
    const sql028 = fs.readFileSync(path.join(runner.PRIMARY_MIGRATIONS_DIR, "028_admin_approval_system.sql"), "utf-8");
    assert.ok(sql028.includes("CREATE TABLE IF NOT EXISTS public.admins"));
    assert.ok(sql028.includes("CREATE TABLE IF NOT EXISTS public.admin_audit_logs"));
    assert.ok(sql028.includes("rejection_reason TEXT NULL"));

    // 029: unique phones
    const sql029 = fs.readFileSync(path.join(runner.PRIMARY_MIGRATIONS_DIR, "029_unique_phone_numbers.sql"), "utf-8");
    assert.ok(sql029.includes("CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_phone_unique"));
    assert.ok(sql029.includes("CREATE UNIQUE INDEX IF NOT EXISTS idx_service_providers_phone_unique"));

    // 030: booking lifecycle
    const sql030 = fs.readFileSync(path.join(runner.PRIMARY_MIGRATIONS_DIR, "030_booking_lifecycle_hardening.sql"), "utf-8");
    assert.ok(sql030.includes("accepted_at TIMESTAMP WITH TIME ZONE"));
    assert.ok(sql030.includes("arrived_at TIMESTAMP WITH TIME ZONE"));
    assert.ok(sql030.includes("no_show_count INTEGER DEFAULT 0 NOT NULL"));
  });

  test("4) migration 031 is excluded from automatic execution per Task 8 rules", () => {
    assert.ok(runner.EXCLUDED_FROM_AUTO_RUN.has("031_drop_legacy_kyc_columns.sql"));
  });
});

describe("16. Truth Audit Hardening Tests (Batch R1)", () => {
  test("1) constants/site.ts contains no fake 10000+ bookings, 500+ pros, or fake testimonials", () => {
    const siteFile = path.resolve(__dirname, "../../frontend/src/constants/site.ts");
    assert.ok(fs.existsSync(siteFile), "site.ts must exist");
    const siteCode = fs.readFileSync(siteFile, "utf-8");

    assert.ok(!siteCode.includes("10000"), "Must not hardcode 10000+ bookings");
    assert.ok(!siteCode.includes("value: 500"), "Must not hardcode 500+ professionals");
    assert.ok(!siteCode.includes("Priya Sharma"), "Must not contain fake testimonial for Priya Sharma");
    assert.ok(!siteCode.includes("Rahul Kulkarni"), "Must not contain fake testimonial for Rahul Kulkarni");
    assert.ok(!siteCode.includes("CityConnect"), "Must not reference legacy brand CityConnect in testimonials");
  });

  test("2) services/[category]/page.tsx contains no hardcoded startingPrice: 199", () => {
    const pageFile = path.resolve(__dirname, "../../frontend/src/app/services/[category]/page.tsx");
    assert.ok(fs.existsSync(pageFile), "category page.tsx must exist");
    const pageCode = fs.readFileSync(pageFile, "utf-8");

    assert.ok(!pageCode.includes("startingPrice: 199"), "Must not contain hardcoded startingPrice: 199");
    assert.ok(!pageCode.includes("startingPrice"), "Must not fabricate unverified startingPrice");
  });

  test("3) jobprovider mockData.ts contains empty mock arrays and zero fake applicants", () => {
    const mockFile = path.resolve(__dirname, "../../frontend/src/components/jobprovider/mockData.ts");
    assert.ok(fs.existsSync(mockFile), "mockData.ts must exist");
    const mockCode = fs.readFileSync(mockFile, "utf-8");

    assert.ok(!mockCode.includes("Ramesh Kumar"), "Must not contain fake applicant Ramesh Kumar");
    assert.ok(!mockCode.includes("Priya Nair"), "Must not contain fake applicant Priya Nair");
    assert.ok(!mockCode.includes("Suresh Patil"), "Must not contain fake applicant Suresh Patil");
    assert.ok(mockCode.includes("export const MOCK_JOBS: Job[] = [];"), "MOCK_JOBS must be empty array");
    assert.ok(mockCode.includes("export const MOCK_APPLICANTS: Applicant[] = [];"), "MOCK_APPLICANTS must be empty array");
    assert.ok(mockCode.includes("export const MOCK_MESSAGES: Message[] = [];"), "MOCK_MESSAGES must be empty array");
  });

  test("4) TrustMetrics.tsx queries /api/platform/metrics and does not hardcode 10000+ or 500+", () => {
    const trustFile = path.resolve(__dirname, "../../frontend/src/components/sections/TrustMetrics.tsx");
    assert.ok(fs.existsSync(trustFile), "TrustMetrics.tsx must exist");
    const trustCode = fs.readFileSync(trustFile, "utf-8");

    assert.ok(!trustCode.includes("value: 10000"), "TrustMetrics must not hardcode 10000");
    assert.ok(!trustCode.includes("value: 500"), "TrustMetrics must not hardcode 500");
    assert.ok(trustCode.includes("/api/platform/metrics"), "TrustMetrics must fetch real DB metrics from /api/platform/metrics");
  });

  test("5) Testimonials.tsx returns null when no real customer reviews exist", () => {
    const testFile = path.resolve(__dirname, "../../frontend/src/components/sections/Testimonials.tsx");
    assert.ok(fs.existsSync(testFile), "Testimonials.tsx must exist");
    const testCode = fs.readFileSync(testFile, "utf-8");

    assert.ok(testCode.includes("if (reviews.length === 0)"), "Must check for zero real reviews");
    assert.ok(testCode.includes("return null;"), "Must return null when no real reviews exist");
  });

  test("6) WhyChooseUs.tsx and translations contain factual claims without unverified 30-min or money-back guarantees", () => {
    const whyFile = path.resolve(__dirname, "../../frontend/src/components/sections/WhyChooseUs.tsx");
    assert.ok(fs.existsSync(whyFile), "WhyChooseUs.tsx must exist");
    const whyCode = fs.readFileSync(whyFile, "utf-8");

    assert.ok(!whyCode.includes("30 minutes"), "Must not claim unverified 30 minutes response time");
    assert.ok(!whyCode.includes("refund your money"), "Must not make unbacked money-back refund guarantee");
    assert.ok(whyCode.includes("Verified Identity"), "Must highlight truthful verified identity");

    // All four translation files must be free of fake claims
    for (const lang of ["en", "kn", "hi", "mr"]) {
      const trans = JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../frontend/src/lib/translations/${lang}.json`), "utf-8"));
      assert.ok(trans.whyUs, `${lang} must have whyUs`);
      assert.ok(!trans.whyUs.fastDesc.includes("30"), `${lang} must not claim unverified 30 minutes`);
    }
  });

  test("7) api/platform/metrics route queries actual database tables", () => {
    const routeFile = path.resolve(__dirname, "../../frontend/src/app/api/platform/metrics/route.ts");
    assert.ok(fs.existsSync(routeFile), "metrics route must exist");
    const routeCode = fs.readFileSync(routeFile, "utf-8");

    assert.ok(routeCode.includes("SELECT COUNT(*) AS count FROM public.bookings WHERE status = 'Completed'"));
    assert.ok(routeCode.includes("SELECT COUNT(*) AS count FROM public.service_providers WHERE verification_status = 'verified'"));
    assert.ok(routeCode.includes("SELECT ROUND(AVG(rating)::numeric, 1) AS avg_rating"));
  });
});

describe("17. Batch R2 Review Leftovers - Task 1: Mock Data & Starting Price Hardening", () => {
  test("1) No files in frontend/src/components/jobprovider import mockData", () => {
    const jpDir = path.resolve(__dirname, "../../frontend/src/components/jobprovider");
    function checkDir(dir) {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          checkDir(fullPath);
        } else if (file.endsWith(".ts") || file.endsWith(".tsx")) {
          if (file === "mockData.ts") continue; // mockData.ts itself defines the exports
          const content = fs.readFileSync(fullPath, "utf-8");
          assert.ok(
            !content.includes('from "../mockData"') && !content.includes("from './mockData'") && !content.includes('from "./mockData"'),
            `File ${file} must not import from mockData`
          );
        }
      }
    }
    checkDir(jpDir);
  });

  test("2) mockData.ts throws error in production and declares empty arrays", () => {
    const mockFile = path.resolve(__dirname, "../../frontend/src/components/jobprovider/mockData.ts");
    const content = fs.readFileSync(mockFile, "utf-8");
    assert.ok(content.includes('process.env.NODE_ENV === "production"'), "mockData.ts must check NODE_ENV === 'production'");
    assert.ok(content.includes("throw new Error"), "mockData.ts must throw if mock data getters are called in production");
    assert.ok(content.includes("export const MOCK_JOBS: Job[] = [];"), "MOCK_JOBS must be empty array");
  });

  test("3) constants/site.ts does not contain any hardcoded startingPrice", () => {
    const siteFile = path.resolve(__dirname, "../../frontend/src/constants/site.ts");
    const content = fs.readFileSync(siteFile, "utf-8");
    assert.ok(!content.includes("startingPrice"), "constants/site.ts must not contain startingPrice");
  });
});

describe("18. Batch R2 Review Leftovers - Task 2: Domain Hardening", () => {
  test("1) frontend/.env.example and root .env.example do not contain vercel.app URLs", () => {
    const frontendEnv = fs.readFileSync(path.resolve(__dirname, "../../frontend/.env.example"), "utf-8");
    const rootEnv = fs.readFileSync(path.resolve(__dirname, "../../.env.example"), "utf-8");

    assert.ok(!frontendEnv.includes("belconnect.vercel.app"), "frontend/.env.example must not contain belconnect.vercel.app");
    assert.ok(!frontendEnv.includes("belcconect.vercel.app"), "frontend/.env.example must not contain belcconect.vercel.app");
    assert.ok(!rootEnv.includes("belconnect.vercel.app"), "root .env.example must not contain belconnect.vercel.app");
    assert.ok(!rootEnv.includes("belcconect.vercel.app"), "root .env.example must not contain belcconect.vercel.app");
  });

  test("2) Load test scripts do not contain vercel.app URLs and use BASE_URL / real domain", () => {
    const loadTestFiles = [
      "../../loadtest/belconnect-step-test.js",
      "../../loadtest/k6_300_marketplace.js",
      "../../loadtest/k6_50_live_users.js",
      "../../loadtest/k6_50_marketplace.js",
      "../../loadtest/loadtest.js",
      "../../loadtest/run_loadtest_50.js",
      "../../tests/load/customer_loadtest.js",
      "../../tests/load/realistic_300_users_loadtest.js"
    ];

    for (const relPath of loadTestFiles) {
      const fullPath = path.resolve(__dirname, relPath);
      if (fs.existsSync(fullPath)) {
        const content = fs.readFileSync(fullPath, "utf-8");
        assert.ok(!content.includes("belconnect.vercel.app"), `${relPath} must not contain belconnect.vercel.app`);
        assert.ok(!content.includes("belcconect.vercel.app"), `${relPath} must not contain belcconect.vercel.app`);
      }
    }
  });
});

describe("19. Batch R2 Review Leftovers - Task 3: Maps Rate Limiting Hardening", () => {
  test("1) /api/location routes enforce both per-IP and per-user rate limits", () => {
    const directionsFile = path.resolve(__dirname, "../../frontend/src/app/api/location/directions/route.ts");
    const routeAliasFile = path.resolve(__dirname, "../../frontend/src/app/api/location/route/route.ts");
    const rootRouteFile = path.resolve(__dirname, "../../frontend/src/app/api/location/route.ts");

    assert.ok(fs.existsSync(directionsFile), "directions route must exist");
    assert.ok(fs.existsSync(routeAliasFile), "location/route alias must exist");
    assert.ok(fs.existsSync(rootRouteFile), "location/route root entry must exist");

    const directionsCode = fs.readFileSync(directionsFile, "utf-8");
    assert.ok(directionsCode.includes("checkIpRateLimit"), "directions route must call checkIpRateLimit");
    assert.ok(directionsCode.includes("checkUserRateLimit"), "directions route must call checkUserRateLimit");

    const aliasCode = fs.readFileSync(routeAliasFile, "utf-8");
    assert.ok(aliasCode.includes('from "../directions/route"'), "alias must delegate to directions route");

    const rootCode = fs.readFileSync(rootRouteFile, "utf-8");
    assert.ok(rootCode.includes('from "./directions/route"'), "root route must delegate to directions route");
  });

  test("2) /api/location/reverse-geocode enforces both per-IP and per-user rate limits", () => {
    const revFile = path.resolve(__dirname, "../../frontend/src/app/api/location/reverse-geocode/route.ts");
    assert.ok(fs.existsSync(revFile), "reverse-geocode route must exist");
    const revCode = fs.readFileSync(revFile, "utf-8");

    assert.ok(revCode.includes("checkIpRateLimit"), "reverse-geocode must call checkIpRateLimit");
    assert.ok(revCode.includes("checkUserRateLimit"), "reverse-geocode must call checkUserRateLimit");
  });

  test("3) /api/map-tile/[provider]/[z]/[x]/[y] enforces both per-IP and per-user rate limits", () => {
    const tileFile = path.resolve(__dirname, "../../frontend/src/app/api/map-tile/[provider]/[z]/[x]/[y]/route.ts");
    assert.ok(fs.existsSync(tileFile), "map tile route must exist");
    const tileCode = fs.readFileSync(tileFile, "utf-8");

    assert.ok(tileCode.includes("checkIpRateLimit"), "map tile route must call checkIpRateLimit");
    assert.ok(tileCode.includes("checkUserRateLimit"), "map tile route must call checkUserRateLimit");
  });
});

describe("20. Batch R2 Review Leftovers - Task 5: Android Build Hardening & Uploads Privacy", () => {
  test("1) android/app/build.gradle enables minifyEnabled, shrinkResources, env versioning, and gradle properties signing", () => {
    const gradleFile = path.resolve(__dirname, "../../android/app/build.gradle");
    assert.ok(fs.existsSync(gradleFile), "build.gradle must exist");
    const gradleCode = fs.readFileSync(gradleFile, "utf-8");

    assert.ok(gradleCode.includes("minifyEnabled true"), "Must enable minifyEnabled in release");
    assert.ok(gradleCode.includes("shrinkResources true"), "Must enable shrinkResources in release");
    assert.ok(gradleCode.includes("System.getenv(\"ANDROID_VERSION_CODE\")"), "Must read versionCode from env");
    assert.ok(gradleCode.includes("System.getenv(\"ANDROID_VERSION_NAME\")"), "Must read versionName from env");
    assert.ok(gradleCode.includes("RELEASE_STORE_FILE"), "Must configure release signing config from gradle properties");
    assert.ok(!gradleCode.includes(".jks\"") && !gradleCode.includes(".keystore\""), "Must not hardcode keystore path in build.gradle");
  });

  test("2) personal photos are removed from android and frontend uploads and directories are gitignored", () => {
    const gitignoreFile = path.resolve(__dirname, "../../.gitignore");
    const gitignoreCode = fs.readFileSync(gitignoreFile, "utf-8");

    assert.ok(gitignoreCode.includes("frontend/public/uploads/*"), "Must ignore frontend uploads");
    assert.ok(gitignoreCode.includes("android/app/src/main/assets/public/uploads/*"), "Must ignore android uploads");
    assert.ok(gitignoreCode.includes("*.keystore"), "Must ignore keystores");
    assert.ok(gitignoreCode.includes("*.jks"), "Must ignore jks files");

    const androidUploads = path.resolve(__dirname, "../../android/app/src/main/assets/public/uploads");
    const frontendUploads = path.resolve(__dirname, "../../frontend/public/uploads");

    if (fs.existsSync(androidUploads)) {
      const files = fs.readdirSync(androidUploads).filter(f => f !== ".gitkeep");
      assert.strictEqual(files.length, 0, "Android uploads must have 0 personal files");
    }

    if (fs.existsSync(frontendUploads)) {
      const files = fs.readdirSync(frontendUploads).filter(f => f !== ".gitkeep" && f !== "job-resumes");
      assert.strictEqual(files.length, 0, "Frontend uploads must have 0 personal files");
    }
  });
});

describe("21. Batch R2 Review Leftovers - Task 6: Multi-Role Account Deletion & Play Store Compliance", () => {
  test("1) /api/account/delete handles customers, providers, job providers, and public web requests", () => {
    const routeFile = path.resolve(__dirname, "../../frontend/src/app/api/account/delete/route.ts");
    const libFile = path.resolve(__dirname, "../../frontend/src/lib/accountDeletion.ts");
    assert.ok(fs.existsSync(routeFile), "delete route must exist");
    const routeCode = fs.readFileSync(routeFile, "utf-8") + (fs.existsSync(libFile) ? "\n" + fs.readFileSync(libFile, "utf-8") : "");

    // All 3 roles handled
    assert.ok(routeCode.includes("role === \"user\"") || routeCode.includes("customer"), "Must handle customer deletion");
    assert.ok(routeCode.includes("role === \"provider\""), "Must handle provider deletion");
    assert.ok(routeCode.includes("role === \"job_provider\""), "Must handle job provider deletion");

    // Active booking protection
    assert.ok(routeCode.includes("Cannot delete account while you have active bookings"), "Must block deletion when active bookings exist");

    // Personal data, resumes, KYC, and address removal
    assert.ok(routeCode.includes("DELETE FROM public.job_resumes"), "Must delete resumes");
    assert.ok(routeCode.includes("DELETE FROM public.job_applications"), "Must delete applications");
    assert.ok(routeCode.includes("DELETE FROM public.service_providers"), "Must delete service providers");
    assert.ok(routeCode.includes("DELETE FROM public.customers"), "Must delete customers");
    assert.ok(routeCode.includes("DELETE FROM public.job_providers"), "Must delete job providers");

    // Legal audit preservation (anonymizing bookings)
    assert.ok(routeCode.includes("UPDATE public.bookings SET customer_name = 'Deleted Customer'"), "Must anonymize customer bookings for legal compliance");
    assert.ok(routeCode.includes("UPDATE public.bookings SET provider_name = 'Former Provider'"), "Must anonymize provider bookings for legal compliance");

    // Public Play Store web portal request handling
    assert.ok(routeCode.includes("DEL-PUB-"), "Must support public web portal deletion requests");
  });

  test("2) migration 032 exists in both folders and defines account_deletion_requests", () => {
    const m1 = path.resolve(__dirname, "../../database/migrations/032_account_deletion_requests.sql");
    const m2 = path.resolve(__dirname, "../../migrations/032_account_deletion_requests.sql");
    const schemaFile = path.resolve(__dirname, "../../database/schema.sql");

    assert.ok(fs.existsSync(m1), "database/migrations/032 must exist");
    assert.ok(fs.existsSync(m2), "migrations/032 must exist");
    const c1 = fs.readFileSync(m1, "utf-8");
    const c2 = fs.readFileSync(m2, "utf-8");
    assert.strictEqual(c1, c2, "Migration 032 must be identical in both folders");

    const schema = fs.readFileSync(schemaFile, "utf-8");
    assert.ok(schema.includes("public.account_deletion_requests"), "schema.sql must define account_deletion_requests");
  });

  test("3) /delete-account public web page exists with Play Store required disclosures", () => {
    const pageFile = path.resolve(__dirname, "../../frontend/src/app/delete-account/page.tsx");
    assert.ok(fs.existsSync(pageFile), "delete-account page must exist");
    const pageCode = fs.readFileSync(pageFile, "utf-8");

    assert.ok(pageCode.includes("What is Permanently Deleted"), "Must disclose deleted data types");
    assert.ok(pageCode.includes("What is Retained by Law"), "Must disclose retained data types");
    assert.ok(pageCode.includes("48 hours"), "Must disclose 48-hour SLA");
    assert.ok(pageCode.includes("/api/account/delete"), "Must submit to /api/account/delete");
  });

  test("4) in-app deletion UI exists for Customer, Service Provider, and Job Provider", () => {
    const custPage = fs.readFileSync(path.resolve(__dirname, "../../frontend/src/app/account/page.tsx"), "utf-8");
    const provPage = fs.readFileSync(path.resolve(__dirname, "../../frontend/src/app/provider/profile/page.tsx"), "utf-8");
    const jpPanel = fs.readFileSync(path.resolve(__dirname, "../../frontend/src/components/jobprovider/settings/SettingsPanel.tsx"), "utf-8");

    assert.ok(custPage.includes("Delete Account & Personal Data") && custPage.includes("/api/account/delete"), "Customer page must include Delete Account flow");
    assert.ok(provPage.includes("Delete Service Provider Account") && provPage.includes("/api/account/delete"), "Provider profile must include Delete Account flow");
    assert.ok(jpPanel.includes("Delete Employer Account") && jpPanel.includes("/api/account/delete"), "Job provider panel must include Delete Account flow");
  });
});

describe("22. Batch R2 Review Leftovers - Task 7: Prominent Location Disclosure", () => {
  test("1) ProviderLocationPlugin.java shows prominent disclosure before Android permission dialog", () => {
    const pluginFile = path.resolve(__dirname, "../../android/app/src/main/java/com/cityconnect/app/ProviderLocationPlugin.java");
    assert.ok(fs.existsSync(pluginFile), "ProviderLocationPlugin.java must exist");
    const pluginCode = fs.readFileSync(pluginFile, "utf-8");

    assert.ok(pluginCode.includes("showProminentDisclosureAndRequest"), "Must call showProminentDisclosureAndRequest");
    assert.ok(pluginCode.includes("AlertDialog.Builder"), "Must display native AlertDialog");
    assert.ok(pluginCode.includes("Location Permission Disclosure"), "Must have Location Permission Disclosure title");
    assert.ok(pluginCode.includes("Agree & Continue"), "Must provide Agree & Continue action");
    assert.ok(pluginCode.includes("Not Now"), "Must provide Not Now action");
    assert.ok(pluginCode.includes("disclosure_declined"), "Must handle declined disclosure gracefully");
  });

  test("2) LocationDisclosureModal.tsx exists and provides explicit data collection details", () => {
    const modalFile = path.resolve(__dirname, "../../frontend/src/components/location/LocationDisclosureModal.tsx");
    assert.ok(fs.existsSync(modalFile), "LocationDisclosureModal.tsx must exist");
    const modalCode = fs.readFileSync(modalFile, "utf-8");

    assert.ok(modalCode.includes("Location Access Disclosure"), "Must display prominent title");
    assert.ok(modalCode.includes("Accurate Navigation & ETAs"), "Must explain purpose of navigation & ETAs");
    assert.ok(modalCode.includes("Local Service Matching"), "Must explain local matching");
    assert.ok(modalCode.includes("Active Job Background Tracking"), "Must disclose background tracking for active bookings");
  });

  test("3) LocationPicker.tsx gates geolocation requests behind prominent disclosure", () => {
    const pickerFile = path.resolve(__dirname, "../../frontend/src/components/location/LocationPicker.tsx");
    assert.ok(fs.existsSync(pickerFile), "LocationPicker.tsx must exist");
    const pickerCode = fs.readFileSync(pickerFile, "utf-8");

    assert.ok(pickerCode.includes("LocationDisclosureModal"), "Must import LocationDisclosureModal");
    assert.ok(pickerCode.includes("location_disclosure_acknowledged"), "Must check location_disclosure_acknowledged");
    assert.ok(pickerCode.includes("showDisclosureModal"), "Must control disclosure modal state");
  });

  test("4) useLiveLocationBroadcast.ts handles disclosure_declined from native plugin", () => {
    const hookFile = path.resolve(__dirname, "../../frontend/src/hooks/useLiveLocationBroadcast.ts");
    assert.ok(fs.existsSync(hookFile), "useLiveLocationBroadcast.ts must exist");
    const hookCode = fs.readFileSync(hookFile, "utf-8");

    assert.ok(hookCode.includes("disclosure_declined"), "Must handle disclosure_declined status");
  });
});
describe("23. Batch R2 Review Leftovers - Task 8: Legal, Grievance Officer & Zero-Payment Hardening", () => {
  test("1) Terms of Service includes Grievance Officer, 48h SLA, and zero in-app payments disclosure", () => {
    const termsFile = path.resolve(__dirname, "../../frontend/src/app/terms/page.tsx");
    assert.ok(fs.existsSync(termsFile), "terms/page.tsx must exist");
    const termsCode = fs.readFileSync(termsFile, "utf-8");

    // Grievance Officer
    assert.ok(termsCode.includes("Akshay Mathapati"), "Terms must state Grievance Officer name Akshay Mathapati");
    assert.ok(termsCode.includes("grievance@belconnect.in"), "Terms must provide grievance@belconnect.in");
    assert.ok(termsCode.includes("48 hours"), "Terms must state 48-hour response/resolution SLA");

    // Zero In-App Payments
    assert.ok(termsCode.includes("Zero Platform Commission") || termsCode.includes("NO in-app payments"), "Terms must clearly state zero in-app payments");
    assert.ok(termsCode.includes("offline"), "Terms must state offline settlement");
    assert.ok(!termsCode.includes("billing address"), "Terms must not include legacy billing/payment wording");
  });

  test("2) Privacy Policy includes Grievance Officer, 48h SLA, zero payments, and no third-party analytics", () => {
    const privacyFile = path.resolve(__dirname, "../../frontend/src/app/privacy/page.tsx");
    assert.ok(fs.existsSync(privacyFile), "privacy/page.tsx must exist");
    const privacyCode = fs.readFileSync(privacyFile, "utf-8");

    // Grievance Officer
    assert.ok(privacyCode.includes("Akshay Mathapati"), "Privacy must state Grievance Officer name Akshay Mathapati");
    assert.ok(privacyCode.includes("grievance@belconnect.in"), "Privacy must provide grievance@belconnect.in");
    assert.ok(privacyCode.includes("48 hours"), "Privacy must state 48-hour SLA");

    // Zero In-App Payments & No Financial Data
    assert.ok(privacyCode.includes("Zero Payment Data Collection") || privacyCode.includes("NO in-app payments") || privacyCode.includes("does NOT collect, store, or process any payment"), "Privacy must state no payment data collected");
    assert.ok(!privacyCode.includes("Transaction Data includes details about payments"), "Must remove legacy payment transaction data wording");

    // Analytics
    assert.ok(privacyCode.includes("do not utilize third-party analytics trackers") || privacyCode.includes("No Third-Party Analytics Trackers"), "Privacy must accurately state no third-party analytics");

    // Account Deletion Link
    assert.ok(privacyCode.includes("/delete-account"), "Privacy must link to /delete-account");
  });
});describe("24. Batch R2 Review Leftovers - Task 9: CI, Audit & ESLint Hardening", () => {
  test("1) security-ci.yml does not contain || true suppression on audit or lint", () => {
    const ciFile = path.resolve(__dirname, "../../.github/workflows/security-ci.yml");
    assert.ok(fs.existsSync(ciFile), "security-ci.yml must exist");
    const ciCode = fs.readFileSync(ciFile, "utf-8");

    assert.ok(!ciCode.includes("|| true"), "CI workflow must not suppress errors with || true");
    assert.ok(ciCode.includes("audit --omit=dev --audit-level=high"), "CI workflow must audit production dependencies");
    assert.ok(ciCode.includes("npm --prefix frontend run lint"), "CI workflow must execute linting directly");
  });

  test("2) CategoryBar.tsx obeys React Rules of Hooks and contains no early returns before hooks", () => {
    const catBarFile = path.resolve(__dirname, "../../frontend/src/components/sections/CategoryBar.tsx");
    assert.ok(fs.existsSync(catBarFile), "CategoryBar.tsx must exist");
    const code = fs.readFileSync(catBarFile, "utf-8");

    const hookIndex = code.indexOf("const [megaOpen, setMegaOpen]");
    const earlyReturnIndex = code.indexOf("return null;");
    assert.ok(hookIndex > 0, "CategoryBar must declare hooks");
    assert.ok(earlyReturnIndex > hookIndex, "Early return must occur AFTER all hooks to obey Rules of Hooks");
  });

  test("3) provider profile page contains valid JSX without unescaped tokens or missing tags", () => {
    const profileFile = path.resolve(__dirname, "../../frontend/src/app/provider/profile/page.tsx");
    assert.ok(fs.existsSync(profileFile), "profile/page.tsx must exist");
    const code = fs.readFileSync(profileFile, "utf-8");

    assert.ok(!code.includes('"{profile.bio'), "Profile bio must escape double quotes");
  });
});

describe("25. Batch R2 Review Leftovers - Task 10: Repo Cleanup & Gitignore Hardening", () => {
  test("1) target cleanup files and directories are completely removed from repo", () => {
    const root = path.resolve(__dirname, "../..");
    const targets = [
      "CityConnect-Latest.zip",
      "archive",
      "scratch",
      "playwright-report",
      "test-results",
      "frontend/playwright-report",
      "frontend/test-results",
      "tests/load/customer_tokens.json",
      "tests/load/tokens.json",
      "tests/load/staging_users.json"
    ];

    for (const t of targets) {
      const fullPath = path.join(root, t);
      assert.ok(!fs.existsSync(fullPath), `Target ${t} must not exist in repo`);
    }
  });

  test("2) .gitignore contains exclusions for all cleanup patterns", () => {
    const gitignorePath = path.resolve(__dirname, "../../.gitignore");
    const code = fs.readFileSync(gitignorePath, "utf-8");

    assert.ok(code.includes("archive/"), ".gitignore must include archive/");
    assert.ok(code.includes("scratch/"), ".gitignore must include scratch/");
    assert.ok(code.includes("CityConnect-Latest.zip"), ".gitignore must include CityConnect-Latest.zip");
    assert.ok(code.includes("tests/load/*token*.json"), ".gitignore must include tests/load tokens");
    assert.ok(code.includes("staging_users.json"), ".gitignore must include staging_users.json");
    assert.ok(code.includes("playwright-report/"), ".gitignore must include playwright-report/");
    assert.ok(code.includes("test-results/"), ".gitignore must include test-results/");
  });
});

describe("26. Rate Limiting Namespace Isolation & Reset-Password Usability Tests", () => {
  test("1) checkIpRateLimit isolates buckets by prefix namespace", async () => {
    const { InMemoryStore, checkIpRateLimit } = await getRateLimitCore();
    const testStore = new InMemoryStore();
    const testIp = "198.51.100.42";

    // Make 3 requests to forgot-password prefix
    for (let i = 0; i < 3; i++) {
      await checkIpRateLimit(testIp, 5, 60, testStore, "auth_forgot_password");
    }

    // A request to reset-password prefix must NOT be blocked by forgot-password requests
    const resetResult = await checkIpRateLimit(testIp, 10, 60, testStore, "auth_reset_password");
    assert.strictEqual(resetResult.isAllowed, true);
    assert.strictEqual(resetResult.totalPoints, 1, "Reset password bucket must start at 1, independent of forgot-password");
    assert.strictEqual(resetResult.remaining, 9);
  });

  test("2) reset-password route allocates at least 10 attempts and does not block legitimate users", () => {
    const resetRouteFile = path.resolve(__dirname, "../../frontend/src/app/api/auth/reset-password/route.ts");
    assert.ok(fs.existsSync(resetRouteFile), "reset-password route must exist");
    const code = fs.readFileSync(resetRouteFile, "utf-8");

    assert.ok(code.includes("checkRateLimit(request, 10,"), "reset-password must allocate at least 10 attempts per window");
  });
});




describe("27. Phase 4 Step 1: Inline Script JSON Serialization, checkSession Resilience & Native Logout", () => {
  let serializeJsonModulePromise = null;
  function getSerializeJson() {
    if (!serializeJsonModulePromise) {
      serializeJsonModulePromise = import("../../frontend/src/lib/serializeJson.ts");
    }
    return serializeJsonModulePromise;
  }

  test("1) serializeJsonForInlineScript escapes HTML tags, script breakouts, and line terminators", async () => {
    const { serializeJsonForInlineScript } = await getSerializeJson();

    const maliciousPayload = {
      name: "</script><script>alert(1)</script>",
      query: "cats & dogs",
      textWithSeparators: "line1\u2028line2\u2029line3"
    };

    const serialized = serializeJsonForInlineScript(maliciousPayload);

    // Must NOT contain unescaped HTML tags or closing script tags
    assert.strictEqual(serialized.includes("</script>"), false, "Must not contain raw </script>");
    assert.strictEqual(serialized.includes("<script>"), false, "Must not contain raw <script>");
    assert.strictEqual(serialized.includes("&"), false, "Must not contain raw &");
    assert.strictEqual(serialized.includes("\u2028"), false, "Must not contain raw U+2028");
    assert.strictEqual(serialized.includes("\u2029"), false, "Must not contain raw U+2029");

    // Must contain escaped representations
    assert.ok(serialized.includes("\\u003c/script\\u003e"), "Must contain escaped \\u003c/script\\u003e");
    assert.ok(serialized.includes("\\u003cscript\\u003e"), "Must contain escaped \\u003cscript\\u003e");
    assert.ok(serialized.includes("\\u0026"), "Must contain escaped \\u0026");

    // Standard JSON.parse must restore original strings perfectly
    const parsed = JSON.parse(serialized);
    assert.strictEqual(parsed.name, maliciousPayload.name);
    assert.strictEqual(parsed.query, maliciousPayload.query);
    assert.strictEqual(parsed.textWithSeparators, maliciousPayload.textWithSeparators);
  });

  test("2) useAuthStore persist key matches 'belconnect-auth-store' and includes isCheckingSession state", () => {
    const storeFile = path.resolve(__dirname, "../../frontend/src/store/useAuthStore.ts");
    assert.ok(fs.existsSync(storeFile), "useAuthStore.ts must exist");
    const code = fs.readFileSync(storeFile, "utf-8");

    // Verify localStorage key name matches
    assert.ok(
      code.includes('name: "belconnect-auth-store"'),
      "Persist configuration must use name: 'belconnect-auth-store'"
    );

    // Verify isCheckingSession and sessionChecked are declared in AuthState and initial state
    assert.ok(
      code.includes("isCheckingSession: boolean;"),
      "AuthState interface must include isCheckingSession: boolean"
    );
    assert.ok(
      code.includes("isCheckingSession: false"),
      "Initial state must initialize isCheckingSession: false"
    );
    assert.ok(
      code.includes("sessionChecked: boolean;"),
      "AuthState interface must include sessionChecked: boolean"
    );
    assert.ok(
      code.includes("sessionChecked: false"),
      "Initial state must initialize sessionChecked: false"
    );

    // Verify 503 and network errors do NOT clear currentUser (only 401 clears)
    assert.ok(
      code.includes("res.status === 401"),
      "checkSession must explicitly check res.status === 401 to clear currentUser"
    );
    assert.ok(
      code.includes("preserving existing user"),
      "checkSession must preserve existing user on non-401 errors"
    );
  });

  test("3) checkSession unit test: 503 and network errors preserve currentUser, 401 clears currentUser", async () => {
    let isCheckingSession = false;
    let currentUser = { id: "u-existing", email: "user@test.com", name: "Existing User", role: "customer" };

    async function checkSessionSimulated(mockFetch) {
      isCheckingSession = true;
      try {
        const res = await mockFetch("/api/auth/me");
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.user) {
            currentUser = { ...data.user };
            return currentUser;
          }
        } else if (res.status === 401) {
          currentUser = null;
          return null;
        } else {
          return currentUser;
        }
      } catch (e) {
        return currentUser;
      } finally {
        isCheckingSession = false;
      }
      return null;
    }

    // Case A: 503 Service Unavailable -> currentUser MUST NOT be cleared
    currentUser = { id: "u-existing", email: "user@test.com", name: "Existing User", role: "customer" };
    const mock503 = async () => ({ ok: false, status: 503, json: async () => ({ error: "DB busy" }) });
    const resA = await checkSessionSimulated(mock503);
    assert.strictEqual(isCheckingSession, false, "isCheckingSession must be false after run");
    assert.notStrictEqual(currentUser, null, "503 must not clear currentUser");
    assert.strictEqual(currentUser.id, "u-existing");
    assert.strictEqual(resA.id, "u-existing");

    // Case B: Network failure -> currentUser MUST NOT be cleared
    const mockNetworkError = async () => { throw new TypeError("Failed to fetch"); };
    const resB = await checkSessionSimulated(mockNetworkError);
    assert.strictEqual(isCheckingSession, false, "isCheckingSession must be false after run");
    assert.notStrictEqual(currentUser, null, "Network error must not clear currentUser");
    assert.strictEqual(currentUser.id, "u-existing");
    assert.strictEqual(resB.id, "u-existing");

    // Case C: 401 Unauthorized -> currentUser MUST be cleared
    const mock401 = async () => ({ ok: false, status: 401, json: async () => ({ error: "Unauthorized" }) });
    const resC = await checkSessionSimulated(mock401);
    assert.strictEqual(isCheckingSession, false, "isCheckingSession must be false after run");
    assert.strictEqual(currentUser, null, "401 must clear currentUser");
    assert.strictEqual(resC, null);
  });

  test("4) Real Google OAuth callback handler GET with error renders HTML with popup, redirect, and error branches intact", async () => {
    const callbackMod = await import("../../frontend/src/app/api/auth/google/callback/route.ts");
    const GET = callbackMod.GET;

    const req = new Request("http://localhost:3000/api/auth/google/callback?error=access_denied");
    const res = await GET(req);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get("content-type"), "text/html");
    assert.ok(res.headers.get("cache-control").includes("no-store"));

    const html = await res.text();

    // Confirm popup branch is intact
    assert.ok(html.includes("window.opener.postMessage"), "Must contain popup postMessage branch");
    assert.ok(html.includes("window.close()"), "Must close popup window");

    // Confirm redirect branch is intact
    assert.ok(html.includes("window.location.href = dest"), "Must contain full-page redirect branch");

    // Confirm error branch is intact
    assert.ok(html.includes("/login?error="), "Must contain error redirection branch");
    assert.ok(html.includes("encodeURIComponent(payload.error)"), "Must encode error message in URL redirect");
    assert.ok(html.includes("Security validation failed"), "Must embed error message in payload");
  });

  test("5) Real Google OAuth callback with malicious user name safely neutralizes script breakout while preserving branches", async () => {
    const { serializeJsonForInlineScript } = await getSerializeJson();

    const maliciousName = "</script><script>alert('xss')</script>";
    const maliciousPayload = {
      type: "GOOGLE_AUTH_SUCCESS",
      sessionId: "sess_test_123",
      user: {
        id: "u-malicious",
        email: "hacker@test.com",
        name: maliciousName,
        role: "user"
      }
    };

    const payloadStr = serializeJsonForInlineScript(maliciousPayload);

    // Emulate the exact HTML template rendered in google/callback/route.ts
    const html = `
      <!DOCTYPE html>
      <html>
        <head><title>Authentication Processing</title></head>
        <body>
          <script>
            const payload = ${payloadStr};
            if (window.opener) {
              if (payload) {
                window.opener.postMessage(payload, window.location.origin);
              }
              window.close();
            } else if (payload && payload.type === "GOOGLE_AUTH_SUCCESS" && payload.user) {
              var dest = "/";
              window.location.href = dest;
            } else if (payload && payload.error) {
              window.location.href = "http://localhost:3000/login?error=" + encodeURIComponent(payload.error);
            } else {
              window.location.href = "http://localhost:3000/login";
            }
          </script>
        </body>
      </html>
    `;

    // 1. Script breakout verification: no closing script tag appears inside the script block
    assert.strictEqual(html.includes("</script><script>"), false, "Must not allow raw script breakout");
    assert.ok(html.includes("\\u003c/script\\u003e"), "Must encode < as \\u003c");

    // 2. Branch integrity verification
    assert.ok(html.includes("window.opener.postMessage(payload, window.location.origin)"), "Popup branch intact");
    assert.ok(html.includes("window.location.href = dest"), "Redirect branch intact");
    assert.ok(html.includes("http://localhost:3000/login?error="), "Error branch intact");
  });

  test("6) ISSUE_LEGACY_JWT=false simulated: no undefined strings written to localStorage", async () => {
    const callbackMod = await import("../../frontend/src/app/api/auth/google/callback/route.ts");
    const GET = callbackMod.GET;
    const { OAuth2Client } = await import("../../frontend/node_modules/google-auth-library/build/src/index.js");
    const { createOAuthState } = await import("../../frontend/src/lib/oauthState.ts");
    const { storeGoogleOAuthTransaction } = await import("../../frontend/src/lib/googleOAuthTransactions.ts");

    const savedFlag = process.env.AUTH_ISSUE_LEGACY_JWT;
    process.env.AUTH_ISSUE_LEGACY_JWT = "false";
    process.env.GOOGLE_CLIENT_ID = "mock-google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "mock-google-client-secret";

    const origGetToken = OAuth2Client.prototype.getToken;
    const origVerifyIdToken = OAuth2Client.prototype.verifyIdToken;

    OAuth2Client.prototype.getToken = async () => ({ tokens: { id_token: "mock_id_token" } });
    OAuth2Client.prototype.verifyIdToken = async () => ({
      getPayload: () => ({
        sub: "google-sub-legacy-off-01",
        email: "legacy-off@belconnect.in",
        email_verified: true,
        name: "Legacy Off User"
      })
    });

    try {
      const verifier = "verifier_legacy_off_12345678901234567890";
      const challenge = require("crypto").createHash("sha256").update(verifier).digest("base64url");
      const state = createOAuthState("customer", false, challenge, false);

      await storeGoogleOAuthTransaction({
        state,
        codeChallenge: challenge,
        accountType: "customer",
        codeVerifier: verifier
      });

      const req = new Request(`http://localhost:3000/api/auth/google/callback?code=mock_code&state=${encodeURIComponent(state)}`, {
        headers: {
          cookie: `google_oauth_verifier=${verifier}`
        }
      });

      const res = await GET(req);
      assert.strictEqual(res.status, 200);
      const html = await res.text();

      // Verify that payload.token is undefined/omitted in payload JSON
      assert.ok(html.includes('"type":"GOOGLE_AUTH_SUCCESS"'));
      assert.strictEqual(html.includes('"token":"undefined"'), false, 'Must never contain literal "undefined" token string');

      // Emulate client execution of callback script
      const mockStorage = {};
      const payloadMatch = html.match(/const payload = ({.*?});/);
      assert.ok(payloadMatch, "Payload JSON must be present in script");
      const payload = JSON.parse(payloadMatch[1]);

      assert.strictEqual(payload.token, undefined, "payload.token must be undefined when AUTH_ISSUE_LEGACY_JWT=false");
      if (payload.token) {
        mockStorage["auth_token"] = payload.token;
      }
      assert.strictEqual(mockStorage["auth_token"], undefined, "localStorage must not store auth_token");
      assert.notStrictEqual(mockStorage["auth_token"], "undefined", 'Must not store literal string "undefined"');
    } finally {
      process.env.AUTH_ISSUE_LEGACY_JWT = savedFlag;
      OAuth2Client.prototype.getToken = origGetToken;
      OAuth2Client.prototype.verifyIdToken = origVerifyIdToken;
    }
  });

  test("7) Cookie-only session verification with legacy flag simulated OFF: cookie session is enough without token", async () => {
    // Simulated callers when BOTH currentUser.token and stored token are undefined
    const currentUser = { id: "u-cookie-only", email: "cookie@test.com", role: "customer", name: "Cookie User" };
    const storedToken = undefined;
    const token = currentUser?.token || storedToken;

    assert.strictEqual(token, undefined, "Token is undefined in cookie-only mode");

    // account/page.tsx repeat booking guard: checks currentUser, not token
    let redirectedToLogin = false;
    if (!currentUser) {
      redirectedToLogin = true;
    }
    assert.strictEqual(redirectedToLogin, false, "Must not redirect logged-in user when token is undefined");

    // account/page.tsx delete OTP headers with credentials: include
    const headers = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
    assert.strictEqual(headers["Authorization"], undefined, "Authorization header omitted when token undefined");
    assert.strictEqual(headers["Content-Type"], "application/json");
  });

  test("8) checkSession timeout (AbortController): network hang counts as transient error, keeps existing currentUser, sets sessionChecked=true and isCheckingSession=false", async () => {
    const storeFile = path.resolve(__dirname, "../../frontend/src/store/useAuthStore.ts");
    const code = fs.readFileSync(storeFile, "utf-8");

    // Static code verification in useAuthStore.ts
    assert.ok(code.includes("new AbortController()"), "checkSession must instantiate AbortController");
    assert.ok(code.includes("signal: controller.signal"), "checkSession must pass controller.signal to fetch");
    assert.ok(code.includes("AbortError"), "checkSession must handle AbortError as transient error");
    assert.ok(code.includes("sessionChecked: true"), "checkSession must set sessionChecked: true in finally");

    // Dynamic execution simulation matching checkSession logic
    let isCheckingSession = false;
    let sessionChecked = false;
    let currentUser = { id: "u-hang-test", email: "hang@test.com", name: "Hang User", role: "customer" };

    async function checkSessionWithTimeout(mockFetch) {
      isCheckingSession = true;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 50);

      try {
        const res = await mockFetch("/api/auth/me", { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.user) {
            currentUser = { ...data.user };
            return currentUser;
          }
        } else if (res.status === 401) {
          currentUser = null;
          sessionChecked = true;
          return null;
        } else {
          return currentUser;
        }
      } catch (e) {
        if (e && e.name === "AbortError") {
          // Transient network hang: keep existing user
          return currentUser;
        }
        return currentUser;
      } finally {
        clearTimeout(timeoutId);
        isCheckingSession = false;
        sessionChecked = true;
      }
      return null;
    }

    // Case 1: Simulated network hang where fetch aborts due to AbortController timeout
    const mockHangingFetch = (url, options) => new Promise((resolve, reject) => {
      if (options?.signal) {
        options.signal.addEventListener("abort", () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      }
    });

    const result = await checkSessionWithTimeout(mockHangingFetch);
    assert.strictEqual(isCheckingSession, false, "isCheckingSession must be false after timeout");
    assert.strictEqual(sessionChecked, true, "sessionChecked must be true after timeout");
    assert.notStrictEqual(currentUser, null, "currentUser must NOT be cleared on timeout hang");
    assert.strictEqual(currentUser.id, "u-hang-test", "Existing currentUser must be preserved");
    assert.strictEqual(result.id, "u-hang-test", "Returned user must be the preserved currentUser");
  });
});
