import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);

const FRONTEND_ROOT = path.resolve(process.cwd());
const REPO_ROOT = path.resolve(FRONTEND_ROOT, "..");

function loadTsModule(relPath) {
  const cache = new Map();
  function load(absPath) {
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const source = fs.readFileSync(absPath, "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: absPath,
    }).outputText;

    const mod = { exports: {} };
    cache.set(absPath, mod);

    const localRequire = (specifier) => {
      if (specifier.startsWith(".")) {
        const base = path.resolve(path.dirname(absPath), specifier);
        const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`];
        for (const cand of candidates) {
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
            return cand.endsWith(".ts") || cand.endsWith(".tsx") ? load(cand) : require(cand);
          }
        }
      }
      return require(specifier);
    };

    const fn = new vm.Script(`(function(exports, require, module, __filename, __dirname) { ${transpiled}\n})`, {
      filename: absPath,
    }).runInThisContext();
    fn(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
    return mod.exports;
  }
  return load(path.resolve(FRONTEND_ROOT, relPath));
}

const {
  InMemoryStore,
  normalizeIpAddress,
  getClientIp,
  hashAccountIdentifier,
  checkIpRateLimit,
  checkUserRateLimit,
  checkAccountCooldown,
  recordLoginFailure,
  recordLoginSuccess,
} = loadTsModule("src/lib/rateLimitCore.ts");

const {
  RATE_LIMIT_POLICIES,
  getExponentialBackoffSeconds,
  isTurnstileEnabled,
} = loadTsModule("src/lib/rateLimitConfig.ts");

const { verifyOptionalTurnstileToken } = loadTsModule("src/lib/turnstile.ts");

test("IPv6 /64 normalization and IPv4-mapped stripping", () => {
  const a = normalizeIpAddress("2001:db8:1234:5678::1");
  const b = normalizeIpAddress("2001:db8:1234:5678:abcd:ef01:2345:6789");
  assert.equal(a, "2001:0db8:1234:5678::/64");
  assert.equal(b, "2001:0db8:1234:5678::/64");
  assert.equal(normalizeIpAddress("::ffff:203.0.113.42"), "203.0.113.42");
  assert.equal(normalizeIpAddress("198.51.100.7:8080"), "198.51.100.7");
});

test("Trusted proxy IP extraction resists spoofed x-forwarded-for", () => {
  const reqWithVercel = new Request("https://belconnect.example/api/auth/login", {
    headers: {
      "x-forwarded-for": "1.2.3.4, 5.6.7.8",
      "x-vercel-forwarded-for": "198.51.100.99",
    },
  });
  assert.equal(getClientIp(reqWithVercel), "198.51.100.99");

  const reqWithRightmostXff = new Request("https://belconnect.example/api/auth/login", {
    headers: {
      "x-forwarded-for": "1.1.1.1, 203.0.113.55",
    },
  });
  assert.equal(getClientIp(reqWithRightmostXff), "203.0.113.55");
});

test("Account identifier hashing hides raw email PII", () => {
  const h1 = hashAccountIdentifier("  User@Example.COM ");
  const h2 = hashAccountIdentifier("user@example.com");
  assert.equal(h1, h2);
  assert.equal(h1.length, 40);
  assert.equal(h1.includes("user"), false);
  assert.equal(h1.includes("@"), false);
});

test("Exponential backoff schedule progresses 2s..60s cap", () => {
  assert.equal(getExponentialBackoffSeconds(1), 0);
  assert.equal(getExponentialBackoffSeconds(3), 0);
  assert.equal(getExponentialBackoffSeconds(4), 2);
  assert.equal(getExponentialBackoffSeconds(5), 4);
  assert.equal(getExponentialBackoffSeconds(6), 8);
  assert.equal(getExponentialBackoffSeconds(7), 16);
  assert.equal(getExponentialBackoffSeconds(8), 32);
  assert.equal(getExponentialBackoffSeconds(9), 60);
  assert.equal(getExponentialBackoffSeconds(15), 60);
});

test("Account cooldown, distributed multi-IP protection, and reset on success", async () => {
  const email = `brute-${Date.now()}@example.com`;
  const store = new InMemoryStore();

  for (let i = 1; i <= 4; i++) {
    const res = await recordLoginFailure(email, 10, 900, store, true);
    assert.equal(res.totalPoints, i);
  }

  const cooldown = await checkAccountCooldown(email, true);
  assert.equal(cooldown.inCooldown, true);
  assert.ok(cooldown.retryAfter >= 1 && cooldown.retryAfter <= 2);
  assert.equal(cooldown.failedAttempts, 4);

  const ip = "198.51.100.77";
  await checkIpRateLimit(ip, 20, 60, store, "auth_login_ip", true, false);
  await recordLoginSuccess(email, store);

  const afterSuccess = await checkAccountCooldown(email, true);
  assert.equal(afterSuccess.inCooldown, false);
  assert.equal(afterSuccess.failedAttempts, 0);

  const ipAfter = await store.get(`rl:auth_login_ip:${ip}`);
  assert.equal(ipAfter.points, 1);
});

test("Fail-closed returns serviceUnavailable when store fails and fallbackToMemory is false", async () => {
  const brokenStore = {
    name: "broken-pg",
    async increment() {
      throw new Error("PG connection refused");
    },
    async reset() {},
    async get() {
      return { points: 0, retryAfter: 0 };
    },
  };

  const failClosedRes = await checkIpRateLimit(
    "203.0.113.10",
    20,
    60,
    brokenStore,
    "auth_login_ip",
    true,
    false
  );
  assert.equal(failClosedRes.isAllowed, false);
  assert.equal(failClosedRes.serviceUnavailable, true);

  const fallbackRes = await checkIpRateLimit(
    "203.0.113.11",
    20,
    60,
    brokenStore,
    "provider_search",
    false,
    true
  );
  assert.equal(fallbackRes.isAllowed, true);
  assert.equal(fallbackRes.serviceUnavailable, undefined);
});

test("Concurrent requests cannot bypass IP or user rate limits", async () => {
  const store = new InMemoryStore();
  const results = await Promise.all(
    Array.from({ length: 25 }, () =>
      checkIpRateLimit("198.51.100.123", 20, 60, store, "auth_login_ip", true, false)
    )
  );
  const allowed = results.filter((r) => r.isAllowed).length;
  const blocked = results.filter((r) => !r.isAllowed).length;
  assert.equal(allowed, 20);
  assert.equal(blocked, 5);
});

test("Optional Turnstile verification stays off unless enabled and blocks missing token when enabled", async () => {
  const prevFlag = process.env.TURNSTILE_ENABLED;
  const prevSecret = process.env.TURNSTILE_SECRET_KEY;
  try {
    delete process.env.TURNSTILE_ENABLED;
    assert.equal(isTurnstileEnabled(), false);

    const req = new Request("https://belconnect.example/api/auth/login");
    const offRes = await verifyOptionalTurnstileToken(req, null, true);
    assert.equal(offRes.verified, true);

    process.env.TURNSTILE_ENABLED = "true";
    process.env.TURNSTILE_SECRET_KEY = "test-secret";
    assert.equal(isTurnstileEnabled(), true);

    const missingRes = await verifyOptionalTurnstileToken(req, null, true);
    assert.equal(missingRes.verified, false);
  } finally {
    if (prevFlag === undefined) delete process.env.TURNSTILE_ENABLED;
    else process.env.TURNSTILE_ENABLED = prevFlag;
    if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prevSecret;
  }
});

test("Policy registry and route hardening wiring are complete", () => {
  assert.equal(RATE_LIMIT_POLICIES.authLoginIp.failClosed, true);
  assert.equal(RATE_LIMIT_POLICIES.authLoginIp.maxRequests, 20);
  assert.equal(RATE_LIMIT_POLICIES.adminLogin.maxRequests, 5);
  assert.equal(RATE_LIMIT_POLICIES.bookingCreate.maxRequests, 10);
  assert.equal(RATE_LIMIT_POLICIES.callInitiatePair.maxRequests, 3);
  assert.equal(RATE_LIMIT_POLICIES.liveLocationUpdate.fallbackToMemory, true);

  const requiredFrontendFiles = [
    "src/app/api/auth/login/route.ts",
    "src/app/api/admin/auth/login/route.ts",
    "src/app/api/auth/register/route.ts",
    "src/app/api/auth/forgot-password/route.ts",
    "src/app/api/auth/verify-reset-otp/route.ts",
    "src/app/api/auth/reset-password/route.ts",
    "src/app/api/account/delete/route.ts",
    "src/app/api/bookings/route.ts",
    "src/app/api/bookings/[id]/route.ts",
    "src/app/api/calls/route.ts",
    "src/app/api/chat/conversations/[id]/messages/route.ts",
    "src/app/api/bookings/[id]/reviews/route.ts",
    "src/app/api/provider/availability/route.ts",
    "src/app/api/services/route.ts",
    "src/app/api/push/subscribe/route.ts",
    "src/app/api/bookings/[id]/provider-location/route.ts",
    "src/app/api/bookings/[id]/provider-location-native/route.ts",
    "src/app/api/bookings/[id]/customer-location/route.ts",
    "src/app/api/users/block/route.ts",
    "src/app/api/bookings/[id]/report/route.ts",
    "src/app/api/calls/[id]/report/route.ts",
  ];

  for (const rel of requiredFrontendFiles) {
    const content = fs.readFileSync(path.join(FRONTEND_ROOT, rel), "utf8");
    assert.ok(
      content.includes("enforcePolicyRateLimit"),
      `Expected enforcePolicyRateLimit in ${rel}`
    );
  }

  const backendServer = fs.readFileSync(
    path.join(REPO_ROOT, "backend", "src", "server.js"),
    "utf8"
  );
  assert.ok(backendServer.includes("checkSocketRateLimit"));
});

test("Rate limit check micro-benchmark completes well under 5ms p95", async () => {
  const store = new InMemoryStore();
  const durations = [];
  for (let i = 0; i < 200; i++) {
    const start = performance.now();
    await checkUserRateLimit(`bench-user-${i % 10}`, 1000, 60, store, "bench", false, true);
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  const p95 = durations[Math.floor(durations.length * 0.95)];
  assert.ok(p95 < 5, `Expected p95 < 5ms, got ${p95.toFixed(3)}ms`);
});
