const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.join(__dirname, "../..");
const manifestPath = path.join(rootDir, "frontend/public/manifest.webmanifest");
const swPath = path.join(rootDir, "frontend/public/sw.js");
const offlinePath = path.join(rootDir, "frontend/public/offline.html");
const appleIconPath = path.join(rootDir, "frontend/public/apple-touch-icon.png");
const subscribeRoutePath = path.join(rootDir, "frontend/src/app/api/push/subscribe/route.ts");
const sendRoutePath = path.join(rootDir, "frontend/src/app/api/push/send/route.ts");
const callProviderPath = path.join(rootDir, "frontend/src/components/calls/CallProvider.tsx");
const installBtnPath = path.join(rootDir, "frontend/src/components/common/InstallAppButton.tsx");

test("Manifest availability and required PWA fields", () => {
  const raw = fs.readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(raw);

  assert.equal(manifest.name, "BelConnect");
  assert.equal(manifest.short_name, "BelConnect");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#2563EB");
  assert.equal(manifest.background_color, "#0B0F19");

  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes("192x192"), "Missing 192x192 icon");
  assert.ok(sizes.includes("512x512"), "Missing 512x512 icon");

  for (const icon of manifest.icons) {
    const iconFile = path.join(rootDir, "frontend/public", icon.src);
    assert.ok(fs.existsSync(iconFile), `Missing icon file ${icon.src}`);
  }

  assert.ok(fs.existsSync(appleIconPath), "Missing apple-touch-icon.png");
  const applePng = fs.readFileSync(appleIconPath);
  assert.equal(applePng.readUInt32BE(16), 180, "apple-touch-icon width must be 180");
  assert.equal(applePng.readUInt32BE(20), 180, "apple-touch-icon height must be 180");
});

test("Service worker bypasses sensitive routes, includes offline fallback, and validates notification clicks", () => {
  const sw = fs.readFileSync(swPath, "utf8");
  assert.ok(fs.existsSync(offlinePath), "Missing public/offline.html");
  assert.ok(sw.includes("/offline.html"), "SW must reference /offline.html");
  assert.ok(sw.includes("/manifest.webmanifest"), "SW must reference /manifest.webmanifest");

  for (const prefix of ["/api/", "/admin", "/auth", "/account", "/book", "/provider"]) {
    assert.ok(sw.includes(`"${prefix}"`), `SW must bypass sensitive prefix ${prefix}`);
  }

  assert.ok(sw.includes("SKIP_WAITING"), "SW must support safe SKIP_WAITING update message");
  assert.ok(sw.includes("Incoming BelConnect Call"), "SW must use privacy-safe lock-screen call title");
  assert.ok(sw.includes("sanitizeSameOriginPath"), "SW must validate notification click destinations as same-origin");
});

test("Push subscription endpoints enforce auth, HTTPS validation, DELETE support, and rate limiting", () => {
  const src = fs.readFileSync(subscribeRoutePath, "utf8");
  assert.ok(src.includes("assertCsrfOrigin"), "Missing CSRF origin check");
  assert.ok(src.includes("getAuthenticatedUser"), "Missing authentication check");
  assert.ok(src.includes("export async function POST"), "Missing POST handler");
  assert.ok(src.includes("export async function DELETE"), "Missing DELETE handler");
  assert.ok(src.includes("isValidPushEndpoint"), "Missing HTTPS endpoint validation");
  assert.ok(src.includes("isRateLimited"), "Missing rate limiting");
});

test("Notification send endpoint enforces authorization, rate limiting, and safe URLs", () => {
  const src = fs.readFileSync(sendRoutePath, "utf8");
  assert.ok(src.includes("timingSafeMatch"), "Missing timing-safe secret verification");
  assert.ok(src.includes("isSendRateLimited"), "Missing rate limiting on push/send");
  assert.ok(src.includes('safeData.url.startsWith("//")'), "Missing same-origin path check on push/send");
});

test("CallProvider handles expired/missed calls on notification tap and InstallAppButton shows iPhone steps", () => {
  const cp = fs.readFileSync(callProviderPath, "utf8");
  assert.ok(cp.includes("This call has expired"), "Missing expired call notice in CallProvider");
  assert.ok(cp.includes("data.call.receiverId === currentUserIdRef.current"), "Missing recipient check on notification tap");

  const installBtn = fs.readFileSync(installBtnPath, "utf8");
  assert.ok(installBtn.includes("Add to Home Screen"), "Missing iPhone Add to Home Screen guide");
  assert.ok(installBtn.includes("Safari"), "Missing Safari instruction for iPhone");
});

test("Notification persistence awaits SW ready, syncs without duplicates, and detaches on logout", () => {
  const regSw = fs.readFileSync(path.join(rootDir, "frontend/src/lib/registerSW.ts"), "utf8");
  assert.ok(regSw.includes("waitForReadyRegistration"), "Must await ready SW registration on reopen");
  assert.ok(regSw.includes("syncExistingWebPushSubscription"), "Must sync existing subscription cleanly");
  assert.ok(regSw.includes("detachPushSubscriptionOnLogout"), "Must detach subscription on logout");
  assert.ok(regSw.includes("WEB_PUSH_OPT_IN_KEY"), "Must track explicit opt-in/opt-out");

  const card = fs.readFileSync(path.join(rootDir, "frontend/src/components/settings/WebPushSettingsCard.tsx"), "utf8");
  assert.ok(card.includes("Checking notification status"), "Must show loading while checking status");
  assert.ok(card.includes("visibilitychange"), "Must refresh status on foreground return");
  assert.ok(card.includes("syncExistingWebPushSubscription"), "Must sync existing subscription on mount");

  const authStore = fs.readFileSync(path.join(rootDir, "frontend/src/store/useAuthStore.ts"), "utf8");
  assert.ok(authStore.includes("detachPushSubscriptionOnLogout"), "Logout must detach device push endpoint");
});

test("Location gate supports explicit Use Current Location, error handling, and manual fallback", () => {
  const locGate = fs.readFileSync(path.join(rootDir, "frontend/src/lib/locationGate.ts"), "utf8");
  assert.ok(locGate.includes("requestCurrentBrowserLocation"), "Missing explicit browser location helper");
  assert.ok(locGate.includes("PERMISSION_DENIED"), "Must handle permission denied");
  assert.ok(locGate.includes("TIMEOUT"), "Must handle timeout");
  assert.ok(locGate.includes("unavailable"), "Must handle unavailable GPS");

  const bookPage = fs.readFileSync(path.join(rootDir, "frontend/src/app/book/page.tsx"), "utf8");
  assert.ok(bookPage.includes("Use Current Location"), "Booking flow must have Use Current Location button");

  const hero = fs.readFileSync(path.join(rootDir, "frontend/src/components/sections/Hero.tsx"), "utf8");
  assert.ok(hero.includes("Use Current Location"), "Hero area selector must have Use Current Location button");
});
