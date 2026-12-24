const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "../../");

describe("Direct Admin Provider Approval Flow (No eKYC/Selfie)", () => {
  test("1) Old KYC and eKYC API routes are removed and UI routes redirect to /provider", () => {
    for (const rel of [
      "frontend/src/app/api/ekyc/start/route.ts",
      "frontend/src/app/api/ekyc/document/route.ts",
      "frontend/src/app/api/ekyc/selfie/route.ts",
      "frontend/src/app/api/ekyc/submit/route.ts",
      "frontend/src/app/api/ekyc/status/route.ts",
      "frontend/src/app/api/ekyc/me/route.ts",
      "frontend/src/app/api/provider/kyc/route.ts",
      "frontend/src/app/api/admin/ekyc/route.ts"
    ]) {
      assert.strictEqual(fs.existsSync(path.join(rootDir, rel)), false, `${rel} must be removed`);
    }

    for (const rel of [
      "frontend/src/app/provider/kyc/page.tsx",
      "frontend/src/app/provider/ekyc/page.tsx",
      "frontend/src/app/provider/ekyc/document/page.tsx",
      "frontend/src/app/provider/ekyc/selfie/page.tsx",
      "frontend/src/app/provider/ekyc/status/page.tsx",
      "frontend/src/app/provider/ekyc/success/page.tsx",
      "frontend/src/app/provider/ekyc/verification/page.tsx"
    ]) {
      const code = fs.readFileSync(path.join(rootDir, rel), "utf-8");
      assert.ok(code.includes('router.replace("/provider")'), `${rel} must redirect to /provider`);
    }
  });

  test("2) New providers register as pending (never auto-approved) and admin list includes all unapproved providers", () => {
    const regCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/auth/register/route.ts"), "utf-8");
    assert.ok(regCode.includes("'pending', FALSE"), "New providers must start as pending and unverified");

    const adminListCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/admin/providers/route.ts"), "utf-8");
    assert.ok(
      adminListCode.includes("NOT IN ('verified', 'rejected')"),
      "Admin pending filter must include every unapproved provider"
    );
    assert.ok(adminListCode.includes("service_names") && adminListCode.includes("area_names"), "Must return services and areas");

    const approveCode = fs.readFileSync(
      path.join(rootDir, "frontend/src/app/api/admin/providers/[id]/approve/route.ts"),
      "utf-8"
    );
    assert.ok(approveCode.includes("verificationNote"), "Approve route must require verification note");
    assert.ok(
      !approveCode.includes("provider_kyc_documents") && !approveCode.includes("provider_kyc_selfies"),
      "Approve route must not require document/selfie"
    );
  });

  test("3) Server enforces approval on search, bookings, new calls, and new chats without cutting off active bookings", () => {
    const servicesCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/services/route.ts"), "utf-8");
    assert.ok(servicesCode.includes("verification_status = 'verified'"), "/api/services must filter to verified providers");

    const bookingsCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/bookings/route.ts"), "utf-8");
    assert.ok(bookingsCode.includes("verification_status !== \"verified\""), "/api/bookings must block unapproved providers");

    const callsCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/calls/route.ts"), "utf-8");
    assert.ok(
      callsCode.includes("pending admin approval") && callsCode.includes("SELECT id FROM bookings"),
      "/api/calls must block enquiry calls to unapproved providers unless an active booking exists"
    );

    const chatCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/api/chat/conversations/route.ts"), "utf-8");
    assert.ok(
      chatCode.includes("pending admin approval") && chatCode.includes("SELECT id FROM bookings"),
      "/api/chat/conversations must block new chats with unapproved providers unless an active booking exists"
    );
  });

  test("4) Account deletion still purges legacy KYC records/blobs and legal pages remove KYC collection claims", () => {
    const deletionCode = fs.readFileSync(path.join(rootDir, "frontend/src/lib/accountDeletion.ts"), "utf-8");
    assert.ok(deletionCode.includes("provider_kyc_documents"), "accountDeletion must purge provider_kyc_documents");
    assert.ok(deletionCode.includes("provider_kyc_selfies"), "accountDeletion must purge provider_kyc_selfies");
    assert.ok(deletionCode.includes("legacyBlobPaths"), "accountDeletion must delete legacy KYC blob files");

    const privacyCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/privacy/page.tsx"), "utf-8");
    assert.ok(!privacyCode.toLowerCase().includes("kyc"), "Privacy policy must not mention KYC");

    const termsCode = fs.readFileSync(path.join(rootDir, "frontend/src/app/terms/page.tsx"), "utf-8");
    assert.ok(!termsCode.toLowerCase().includes("kyc verified"), "Terms must not claim KYC verified");
    assert.ok(!termsCode.toLowerCase().includes("government identification credentials"), "Terms must not require government ID credentials");
  });
});
