const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const clarityLibPath = path.join(__dirname, "../../frontend/src/lib/clarity.ts");
const clarityCompPath = path.join(__dirname, "../../frontend/src/components/analytics/MicrosoftClarity.tsx");
const consentCtxPath = path.join(__dirname, "../../frontend/src/components/analytics/AnalyticsConsentContext.tsx");
const nextConfigPath = path.join(__dirname, "../../frontend/next.config.ts");
const privacyPagePath = path.join(__dirname, "../../frontend/src/app/privacy/page.tsx");

test("Clarity helper enforces reviewed public route allowlist and config flags", () => {
  const src = fs.readFileSync(clarityLibPath, "utf8");
  for (const route of ['"/"', '"/about"', '"/services"', '"/blog"', '"/careers"', '"/help"']) {
    assert.ok(src.includes(route), `Expected approved route ${route} in clarity.ts`);
  }
  for (const sensitive of ['"/auth"', '"/account"', '"/admin"', '"/book"', '"/provider"', '"/feedback"']) {
    assert.ok(!src.includes(sensitive), `Sensitive route ${sensitive} must NOT be in clarity.ts allowlist`);
  }
  assert.ok(src.includes("NEXT_PUBLIC_CLARITY_ENABLED"), "Missing NEXT_PUBLIC_CLARITY_ENABLED check");
  assert.ok(src.includes("NEXT_PUBLIC_CLARITY_PROJECT_ID"), "Missing NEXT_PUBLIC_CLARITY_PROJECT_ID check");
  assert.ok(src.includes("stopClaritySession"), "Missing stopClaritySession helper");
  assert.ok(src.includes("clearClarityCookies"), "Missing clearClarityCookies helper");
});

test("MicrosoftClarity component prevents duplicate init and isolates sensitive routes", () => {
  const src = fs.readFileSync(clarityCompPath, "utf8");
  assert.ok(src.includes("__belconnectClarityInitialized"), "Missing duplicate initialization guard");
  assert.ok(src.includes("CLARITY_SCRIPT_ID"), "Missing script element ID guard");
  assert.ok(src.includes('consent === "granted"'), "Missing consent gate");
  assert.ok(src.includes("isApprovedClarityRoute"), "Missing route allowlist gate");
  assert.ok(src.includes("window.location.assign"), "Missing link-click isolation for sensitive routes");
  assert.ok(src.includes("window.location.replace"), "Missing pathname fallback isolation");
  assert.ok(!src.includes('clarity("identify"'), "Must not send user identity/PII to clarity identify");
});

test("Consent provider supports accept, decline, and withdrawal", () => {
  const src = fs.readFileSync(consentCtxPath, "utf8");
  assert.ok(src.includes("acceptConsent"), "Missing acceptConsent");
  assert.ok(src.includes("declineConsent"), "Missing declineConsent");
  assert.ok(src.includes("withdrawConsent"), "Missing withdrawConsent");
  assert.ok(src.includes("stopClaritySession"), "Must stop Clarity session on decline/withdrawal");
});

test("CSP and Privacy Policy are updated for Microsoft Clarity", () => {
  const csp = fs.readFileSync(nextConfigPath, "utf8");
  assert.ok(csp.includes("https://www.clarity.ms"), "Missing clarity.ms in CSP");
  assert.ok(csp.includes("https://*.clarity.ms"), "Missing *.clarity.ms in CSP");
  assert.ok(csp.includes("https://c.bing.com"), "Missing c.bing.com in CSP for c.gif redirect");

  const privacy = fs.readFileSync(privacyPagePath, "utf8");
  assert.ok(privacy.includes("Microsoft Clarity"), "Privacy policy should disclose Microsoft Clarity");
  assert.ok(privacy.includes("AnalyticsConsentControls"), "Privacy policy should include consent withdrawal controls");
});
