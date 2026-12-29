import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("pwaPermissions helper covers notifications, location, microphone, and files without camera or private VAPID keys", () => {
  const helperPath = path.join(process.cwd(), "src/lib/pwaPermissions.ts");
  const src = fs.readFileSync(helperPath, "utf8");

  assert.match(src, /"notifications"\s*\|\s*"location"\s*\|\s*"microphone"\s*\|\s*"files"/);
  assert.doesNotMatch(src, /video:\s*true/i);
  assert.doesNotMatch(src, /permissions\.query\(\{\s*name:\s*"camera"/i);
  assert.doesNotMatch(src, /VAPID_PRIVATE_KEY/);

  // Microphone test must immediately stop tracks in finally
  assert.match(src, /getUserMedia\(\{\s*audio:\s*true\s*\}\)/);
  assert.match(src, /finally\s*\{[\s\S]*track\.stop\(\)/);
});

test("PWAPermissionSetup enforces standalone first-launch gating, native exclusion, and required controls", () => {
  const compPath = path.join(process.cwd(), "src/components/settings/PWAPermissionSetup.tsx");
  const src = fs.readFileSync(compPath, "utf8");

  assert.match(src, /mode === "first-launch" && runtime\.isStandalonePWA && !hasDismissedFirstRunSetup\(\)/);
  assert.match(src, /if \(ctx\.isNativeCapacitor \|\| !statuses\) return null/);
  assert.match(src, /Set Up Permissions/);
  assert.match(src, /Skip for Now/);
  assert.match(src, /Continue to BelConnect/);
  assert.match(src, /Enabled/);
  assert.match(src, /Not enabled/);
  assert.match(src, /Blocked/);
  assert.match(src, /Unsupported/);
  assert.match(src, /syncNotificationsIfGranted/);
  assert.doesNotMatch(src, /VAPID_PRIVATE_KEY/);
});

test("PWAPermissionSetup is mounted in layout, account, and provider profile", () => {
  const layoutSrc = fs.readFileSync(path.join(process.cwd(), "src/app/layout.tsx"), "utf8");
  const accountSrc = fs.readFileSync(path.join(process.cwd(), "src/app/account/page.tsx"), "utf8");
  const profileSrc = fs.readFileSync(path.join(process.cwd(), "src/app/provider/profile/page.tsx"), "utf8");

  assert.match(layoutSrc, /<PWAPermissionSetup mode="first-launch" \/>/);
  assert.match(accountSrc, /<PWAPermissionSetup mode="settings" \/>/);
  assert.match(profileSrc, /<PWAPermissionSetup mode="settings" \/>/);
});
