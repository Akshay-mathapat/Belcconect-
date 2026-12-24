const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "../../");

describe("Phase 2 Bugs (Items 4, 5, 6)", () => {
  test("4) Chat messages route broadcasts to getSignalingUrl() instead of 127.0.0.1", () => {
    const routePath = path.join(rootDir, "frontend/src/app/api/chat/conversations/[id]/messages/route.ts");
    const code = fs.readFileSync(routePath, "utf-8");
    assert.ok(code.includes("getSignalingUrl"), "Must use getSignalingUrl()");
    assert.ok(!code.includes("127.0.0.1"), "Must not hardcode 127.0.0.1");
  });

  test("5) Upload routes enforce Vercel-safe <= 4MB limit with private Blob access", () => {
    const uploadCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/upload/route.ts"), "utf-8");
    assert.ok(uploadCode.includes("4 * 1024 * 1024"), "/api/upload must enforce 4MB limit");
    assert.ok(!uploadCode.includes("10 * 1024 * 1024"), "/api/upload must not allow 10MB body");
    assert.ok(uploadCode.includes('access: "private"'), "/api/upload must keep blobs private");

    const resumeCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/jobs/resume-upload/route.ts"), "utf-8");
    assert.ok(resumeCode.includes("4 * 1024 * 1024"), "/api/jobs/resume-upload must enforce <= 4MB limit");

    const helperPath = path.join(rootDir, "frontend/src/lib/imageCompression.ts");
    assert.ok(fs.existsSync(helperPath), "imageCompression.ts helper must exist");
    const helperCode = fs.readFileSync(helperPath, "utf-8");
    assert.ok(helperCode.includes("compressDocumentImageForUpload"), "Must export compressDocumentImageForUpload");

    for (const rel of [
      "frontend/src/app/api/ekyc/document/route.ts",
      "frontend/src/app/api/ekyc/selfie/route.ts",
      "frontend/src/app/api/provider/kyc/route.ts"
    ]) {
      const code = fs.readFileSync(path.join(rootDir, rel), "utf-8");
      assert.ok(code.includes("4 * 1024 * 1024"), `${rel} must enforce 4MB limit`);
      assert.ok(code.includes('access: "private"'), `${rel} must keep blobs private`);
    }
  });

  test("6) calls table migration 002 exists in both directories and runs before 014", () => {
    const primary = path.join(rootDir, "database/migrations/002_create_calls_table.sql");
    const secondary = path.join(rootDir, "migrations/002_create_calls_table.sql");
    assert.ok(fs.existsSync(primary), "database/migrations/002_create_calls_table.sql must exist");
    assert.ok(fs.existsSync(secondary), "migrations/002_create_calls_table.sql must exist");

    const sql = fs.readFileSync(primary, "utf-8");
    assert.strictEqual(sql, fs.readFileSync(secondary, "utf-8"), "Both migration directories must match");
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS public.calls"), "Must use CREATE TABLE IF NOT EXISTS public.calls");

    const files = fs
      .readdirSync(path.join(rootDir, "database/migrations"))
      .filter((f) => /^\d{3}_.*\.sql$/.test(f))
      .sort((a, b) => parseInt(a.slice(0, 3), 10) - parseInt(b.slice(0, 3), 10));
    const idx002 = files.indexOf("002_create_calls_table.sql");
    const idx014 = files.indexOf("014_call_termination_reasons.sql");
    assert.ok(idx002 !== -1 && idx014 !== -1 && idx002 < idx014, "002_create_calls_table.sql must run before 014_call_termination_reasons.sql");
  });
});
