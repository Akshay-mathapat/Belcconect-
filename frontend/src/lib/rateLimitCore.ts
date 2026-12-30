import crypto from "crypto";
import net from "net";
import { getExponentialBackoffSeconds } from "./rateLimitConfig";

const MAX_MEMORY_ENTRIES = 5000;

export interface RateLimitResult {
  isAllowed: boolean;
  remaining: number;
  retryAfter: number;
  totalPoints: number;
  serviceUnavailable?: boolean;
}

export interface AccountCooldownResult {
  inCooldown: boolean;
  retryAfter: number;
  failedAttempts: number;
  requiresVerification: boolean;
  serviceUnavailable?: boolean;
}

export interface IRateLimitStore {
  name: string;
  increment(key: string, windowSeconds: number): Promise<{ points: number; retryAfter: number }>;
  reset(key: string): Promise<void>;
  get(key: string): Promise<{ points: number; retryAfter: number }>;
}

export class InMemoryStore implements IRateLimitStore {
  name = "memory";
  private map = new Map<string, { points: number; expireAt: number }>();

  async increment(key: string, windowSeconds: number): Promise<{ points: number; retryAfter: number }> {
    const now = Date.now();
    let entry = this.map.get(key);

    if (!entry || now >= entry.expireAt) {
      if (this.map.size >= MAX_MEMORY_ENTRIES) {
        this.cleanup();
      }
      entry = { points: 1, expireAt: now + windowSeconds * 1000 };
      this.map.set(key, entry);
      return { points: 1, retryAfter: windowSeconds };
    }

    entry.points += 1;
    const retryAfter = Math.max(1, Math.ceil((entry.expireAt - now) / 1000));
    return { points: entry.points, retryAfter };
  }

  async reset(key: string): Promise<void> {
    this.map.delete(key);
  }

  async get(key: string): Promise<{ points: number; retryAfter: number }> {
    const now = Date.now();
    const entry = this.map.get(key);
    if (!entry || now >= entry.expireAt) {
      return { points: 0, retryAfter: 0 };
    }
    const retryAfter = Math.max(1, Math.ceil((entry.expireAt - now) / 1000));
    return { points: entry.points, retryAfter };
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [k, v] of this.map.entries()) {
      if (now >= v.expireAt) {
        this.map.delete(k);
      }
    }
    if (this.map.size >= MAX_MEMORY_ENTRIES) {
      const keysToDelete = Array.from(this.map.keys()).slice(0, Math.floor(MAX_MEMORY_ENTRIES * 0.2));
      for (const k of keysToDelete) {
        this.map.delete(k);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }
}

export class UpstashRedisStore implements IRateLimitStore {
  name = "upstash";
  private url: string;
  private token: string;

  constructor(url: string, token: string) {
    this.url = url;
    this.token = token;
  }

  async increment(key: string, windowSeconds: number): Promise<{ points: number; retryAfter: number }> {
    const endpoint = `${this.url.replace(/\/+$/, "")}/pipeline`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", key],
        ["EXPIRE", key, windowSeconds, "NX"],
        ["TTL", key],
      ]),
    });

    if (!res.ok) {
      throw new Error(`Upstash HTTP ${res.status}: ${res.statusText}`);
    }

    const data = await res.json();
    const points = data[0]?.result ?? 1;
    const ttl = data[2]?.result ?? windowSeconds;
    const retryAfter = Math.max(1, typeof ttl === "number" && ttl > 0 ? ttl : windowSeconds);
    return { points, retryAfter };
  }

  async reset(key: string): Promise<void> {
    const endpoint = `${this.url.replace(/\/+$/, "")}/del/${encodeURIComponent(key)}`;
    await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}` },
    }).catch(() => {});
  }

  async get(key: string): Promise<{ points: number; retryAfter: number }> {
    const endpoint = `${this.url.replace(/\/+$/, "")}/pipeline`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["GET", key],
        ["TTL", key],
      ]),
    });

    if (!res.ok) {
      throw new Error(`Upstash HTTP ${res.status}`);
    }

    const data = await res.json();
    const points = parseInt(data[0]?.result || "0", 10);
    const ttl = data[1]?.result ?? 0;
    const retryAfter = Math.max(0, typeof ttl === "number" && ttl > 0 ? ttl : 0);
    return { points, retryAfter };
  }
}

type QueryFunction = (text: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
let activePgQueryFn: QueryFunction | null = null;

export function setPostgresQueryFn(fn: QueryFunction): void {
  activePgQueryFn = fn;
}

export class PostgresRateLimitStore implements IRateLimitStore {
  name = "postgres";
  private queryFn: QueryFunction | null;

  constructor(queryFn?: QueryFunction) {
    this.queryFn = queryFn || activePgQueryFn;
  }

  private async getQueryFn(): Promise<QueryFunction> {
    if (this.queryFn) return this.queryFn;
    if (activePgQueryFn) return activePgQueryFn;
    try {
      const db = await import("./db");
      if (db && typeof db.query === "function") {
        activePgQueryFn = db.query;
        return db.query;
      }
    } catch {}
    throw new Error("PostgreSQL query function not initialized");
  }

  async increment(key: string, windowSeconds: number): Promise<{ points: number; retryAfter: number }> {
    const query = await this.getQueryFn();

    const sql = `
      INSERT INTO rate_limits (key, points, expire_at)
      VALUES ($1, 1, NOW() + ($2 || ' seconds')::interval)
      ON CONFLICT (key) DO UPDATE
      SET points = CASE
            WHEN rate_limits.expire_at < NOW() THEN 1
            ELSE rate_limits.points + 1
          END,
          expire_at = CASE
            WHEN rate_limits.expire_at < NOW() THEN NOW() + ($2 || ' seconds')::interval
            ELSE rate_limits.expire_at
          END
      RETURNING points, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expire_at - NOW()))))::int AS retry_after;
    `;

    const res = await query(sql, [key, windowSeconds]);
    if (!res.rows || res.rows.length === 0) {
      throw new Error("PostgreSQL rate_limits table returned empty row");
    }

    if (Math.random() < 0.02) {
      query("DELETE FROM rate_limits WHERE expire_at < NOW()").catch(() => {});
    }

    const row = res.rows[0];
    return {
      points: Number(row.points) || 1,
      retryAfter: Number(row.retry_after) || windowSeconds,
    };
  }

  async reset(key: string): Promise<void> {
    let query: QueryFunction | null = null;
    try { query = await this.getQueryFn(); } catch { return; }
    await query("DELETE FROM rate_limits WHERE key = $1", [key]);
  }

  async get(key: string): Promise<{ points: number; retryAfter: number }> {
    const query = await this.getQueryFn();

    const sql = `
      SELECT points, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (expire_at - NOW()))))::int AS retry_after
      FROM rate_limits
      WHERE key = $1 AND expire_at > NOW();
    `;
    const res = await query(sql, [key]);
    if (!res.rows || res.rows.length === 0) {
      return { points: 0, retryAfter: 0 };
    }
    const row = res.rows[0];
    return {
      points: Number(row.points) || 0,
      retryAfter: Number(row.retry_after) || 0,
    };
  }
}

export const memoryFallbackStore = new InMemoryStore();
let hasLoggedMemoryWarning = false;

let storeFailureCount = 0;
let lastStoreFailureLogTime = 0;
const STORE_FAILURE_LOG_THROTTLE_MS = 60_000; // Log at most once per minute per instance

export function getStoreFailureCount(): number {
  return storeFailureCount;
}

export function resetStoreFailureCount(): void {
  storeFailureCount = 0;
  lastStoreFailureLogTime = 0;
}

async function handleStoreError(
  storeName: string,
  op: string,
  key: string,
  err: unknown,
  failClosed: boolean = false,
  fallbackToMemory: boolean = false,
  limit: number = 60,
  windowSeconds: number = 60
): Promise<RateLimitResult> {
  storeFailureCount++;
  const now = Date.now();
  const msg = err instanceof Error ? err.message : String(err);

  if (now - lastStoreFailureLogTime >= STORE_FAILURE_LOG_THROTTLE_MS) {
    lastStoreFailureLogTime = now;
    console.warn(
      `[RateLimit] Warning: Store (${storeName}) failed during ${op} for ${key} (total failures: ${storeFailureCount}). Action: ${
        fallbackToMemory ? "falling back to in-memory store" : failClosed ? "failing closed" : "failing open"
      }: ${msg}`
    );
  }

  if (fallbackToMemory) {
    try {
      const isPassiveCheck = op === "email check";
      const { points, retryAfter } = isPassiveCheck
        ? await memoryFallbackStore.get(key)
        : await memoryFallbackStore.increment(key, windowSeconds);
      const isAllowed = (op === "record login failure" || op === "email check")
        ? points < limit
        : points <= limit;
      return {
        isAllowed,
        remaining: Math.max(0, limit - points),
        retryAfter: isAllowed ? 0 : retryAfter,
        totalPoints: points,
      };
    } catch {
      // In-memory fallback error: continue to fail-closed or fail-open
    }
  }

  if (failClosed) {
    return {
      isAllowed: false,
      remaining: 0,
      retryAfter: 60,
      totalPoints: 0,
      serviceUnavailable: true,
    };
  }

  return {
    isAllowed: true,
    remaining: 1,
    retryAfter: 0,
    totalPoints: 0,
  };
}

let activeStoreOverride: IRateLimitStore | null = null;
export function setStoreOverride(store: IRateLimitStore | null): void {
  activeStoreOverride = store;
}

export function resolveStore(): IRateLimitStore {
  if (activeStoreOverride) {
    return activeStoreOverride;
  }
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (upstashUrl && upstashToken) {
    return new UpstashRedisStore(upstashUrl, upstashToken);
  }

  if (activePgQueryFn || process.env.DATABASE_URL || process.env.TEST_DATABASE_URL) {
    return new PostgresRateLimitStore();
  }

  if (!hasLoggedMemoryWarning && typeof window === "undefined") {
    hasLoggedMemoryWarning = true;
    console.warn(
      "[RateLimit] Notice: Neither UPSTASH_REDIS nor PostgreSQL rate_limits is configured. Falling back to in-memory store."
    );
  }

  return memoryFallbackStore;
}

export function normalizeIpAddress(rawIp: string): string {
  let ip = (rawIp || "").trim();
  if (!ip) return "";

  // Strip IPv4-mapped IPv6 prefix ::ffff: before port stripping
  if (ip.toLowerCase().startsWith("::ffff:")) {
    ip = ip.slice(7);
  }

  // Strip surrounding brackets [::1]:port or IPv4:port
  if (ip.startsWith("[")) {
    const endBracket = ip.indexOf("]");
    if (endBracket > 0) ip = ip.slice(1, endBracket);
  } else if (ip.includes(".") && ip.indexOf(":") === ip.lastIndexOf(":") && ip.includes(":")) {
    ip = ip.split(":")[0];
  }

  if (net.isIPv4(ip)) {
    return ip;
  }

  if (net.isIPv6(ip)) {
    // Expand :: and normalize to /64 prefix so host-bit rotation cannot bypass limits
    const lower = ip.toLowerCase().split("%")[0];
    const parts = lower.split("::");
    let head = parts[0] ? parts[0].split(":").filter(Boolean) : [];
    const tail = parts[1] ? parts[1].split(":").filter(Boolean) : [];
    if (parts.length === 2) {
      const missing = Math.max(0, 8 - (head.length + tail.length));
      head = [...head, ...Array(missing).fill("0"), ...tail];
    }
    const normalized = head.slice(0, 4).map((g) => g.padStart(4, "0")).join(":");
    return `${normalized}::/64`;
  }

  return ip;
}

export function hashAccountIdentifier(identifier: string): string {
  const normalized = (identifier || "").trim().toLowerCase();
  return crypto.createHash("sha256").update(`belconnect:acct:${normalized}`).digest("hex").slice(0, 40);
}

export function logRateLimitSecurityEvent(
  eventType: string,
  details: Record<string, string | number | boolean | undefined>
): void {
  const safeFields = Object.entries(details)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  console.warn(`[SECURITY_RATE_LIMIT] event=${eventType} ${safeFields}`);
}

export function getClientIp(request?: Request | { headers?: Headers | Record<string, string | null | undefined> }): string {
  const headers = request && "headers" in request ? request.headers : null;
  if (headers) {
    const getHeader = (name: string): string | null => {
      if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name);
      const rec = headers as Record<string, string | null | undefined>;
      return rec[name] || rec[name.toLowerCase()] || null;
    };

    // 1. Prefer platform-verified headers that cannot be spoofed by clients on Vercel / Cloudflare
    for (const trustedHeader of ["x-vercel-forwarded-for", "cf-connecting-ip", "x-real-ip"]) {
      const val = getHeader(trustedHeader);
      if (val && val.trim()) {
        const candidate = normalizeIpAddress(val.split(",")[0].trim());
        if (candidate) return candidate;
      }
    }

    // 2. Fallback to x-forwarded-for using the rightmost entry (appended by edge proxy, not client-spoofed leftmost)
    const forwarded = getHeader("x-forwarded-for");
    if (forwarded) {
      const hops = forwarded
        .split(",")
        .map((h) => normalizeIpAddress(h))
        .filter(Boolean);
      if (hops.length > 0) {
        return hops[hops.length - 1];
      }
    }
  }

  return `anon_req_${crypto.randomUUID()}`;
}

export async function checkIpRateLimit(
  requestOrIp: Request | string,
  limit: number = 120,
  windowSeconds: number = 60,
  storeOverride?: IRateLimitStore,
  prefix?: string,
  failClosed: boolean = false,
  fallbackToMemory: boolean = false
): Promise<RateLimitResult> {
  const pfx = prefix ? `rl:${prefix}:` : "rl:ip:";
  let ipKey: string;
  if (typeof requestOrIp === "string") {
    ipKey = requestOrIp.startsWith("anon_req_")
      ? requestOrIp
      : `${pfx}${requestOrIp}`;
  } else {
    const clientIp = getClientIp(requestOrIp);
    ipKey = clientIp.startsWith("anon_req_")
      ? clientIp
      : `${pfx}${clientIp}`;
  }

  if (ipKey.startsWith("anon_req_")) {
    return {
      isAllowed: true,
      remaining: limit - 1,
      retryAfter: 0,
      totalPoints: 1,
    };
  }

  const store = storeOverride || resolveStore();

  try {
    const { points, retryAfter } = await store.increment(ipKey, windowSeconds);
    const isAllowed = points <= limit;
    return {
      isAllowed,
      remaining: Math.max(0, limit - points),
      retryAfter: isAllowed ? 0 : retryAfter,
      totalPoints: points,
    };
  } catch (err: unknown) {
    return await handleStoreError(store.name, "IP check", ipKey, err, failClosed, fallbackToMemory, limit, windowSeconds);
  }
}

export async function checkEmailRateLimit(
  email: string,
  limit: number = 10,
  storeOverride?: IRateLimitStore,
  failClosed: boolean = false,
  fallbackToMemory: boolean = false,
  windowSeconds: number = 15 * 60
): Promise<RateLimitResult> {
  const key = `rl:fail:acct:${hashAccountIdentifier(email)}`;
  const store = storeOverride || resolveStore();

  try {
    const { points, retryAfter } = await store.get(key);
    const isAllowed = points < limit;
    return {
      isAllowed,
      remaining: Math.max(0, limit - points),
      retryAfter: isAllowed ? 0 : retryAfter,
      totalPoints: points,
    };
  } catch (err: unknown) {
    return await handleStoreError(store.name, "email check", key, err, failClosed, fallbackToMemory, limit, windowSeconds);
  }
}

export async function checkUserRateLimit(
  userId: string,
  limit: number = 60,
  windowSeconds: number = 60,
  storeOverride?: IRateLimitStore,
  failClosed: boolean = false,
  fallbackToMemory: boolean = false,
  prefix?: string
): Promise<RateLimitResult> {
  const cleanUserId = (userId || "").trim();
  if (!cleanUserId) {
    return {
      isAllowed: true,
      remaining: 1,
      retryAfter: 0,
      totalPoints: 0,
    };
  }

  const key = prefix ? `rl:${prefix}:user:${cleanUserId}` : `rl:user:${cleanUserId}`;
  const store = storeOverride || resolveStore();

  try {
    const { points, retryAfter } = await store.increment(key, windowSeconds);
    const isAllowed = points <= limit;
    return {
      isAllowed,
      remaining: Math.max(0, limit - points),
      retryAfter: isAllowed ? 0 : retryAfter,
      totalPoints: points,
    };
  } catch (err: unknown) {
    return await handleStoreError(store.name, "user check", key, err, failClosed, fallbackToMemory, limit, windowSeconds);
  }
}

const memoryCooldownMap = new Map<string, { points: number; cooldownUntil: number; expireAt: number }>();

export async function checkAccountCooldown(
  email: string,
  failClosed: boolean = true
): Promise<AccountCooldownResult> {
  const key = `rl:fail:acct:${hashAccountIdentifier(email)}`;
  const store = resolveStore();

  if (store.name === "postgres") {
    try {
      const db = await import("./db");
      const res = await db.query(
        `SELECT points,
                GREATEST(0, CEIL(EXTRACT(EPOCH FROM (cooldown_until - NOW()))))::int AS cooldown_secs
         FROM rate_limits
         WHERE key = $1 AND expire_at > NOW()`,
        [key]
      );
      if (!res.rows || res.rows.length === 0) {
        return { inCooldown: false, retryAfter: 0, failedAttempts: 0, requiresVerification: false };
      }
      const points = Number(res.rows[0].points) || 0;
      const cooldownSecs = Number(res.rows[0].cooldown_secs) || 0;
      return {
        inCooldown: cooldownSecs > 0,
        retryAfter: cooldownSecs,
        failedAttempts: points,
        requiresVerification: points > 10,
      };
    } catch (err) {
      if (failClosed) {
        logRateLimitSecurityEvent("RATE_LIMIT_STORE_FAILURE", { op: "checkAccountCooldown", key });
        return { inCooldown: true, retryAfter: 60, failedAttempts: 0, requiresVerification: false, serviceUnavailable: true };
      }
    }
  }

  const now = Date.now();
  const entry = memoryCooldownMap.get(key);
  if (!entry || now >= entry.expireAt) {
    return { inCooldown: false, retryAfter: 0, failedAttempts: 0, requiresVerification: false };
  }
  const cooldownSecs = entry.cooldownUntil > now ? Math.ceil((entry.cooldownUntil - now) / 1000) : 0;
  return {
    inCooldown: cooldownSecs > 0,
    retryAfter: cooldownSecs,
    failedAttempts: entry.points,
    requiresVerification: entry.points > 10,
  };
}

export async function recordLoginFailure(
  email: string,
  limit: number = 10,
  windowSeconds: number = 15 * 60,
  storeOverride?: IRateLimitStore,
  fallbackToMemory: boolean = true
): Promise<RateLimitResult & { backoffSeconds?: number; requiresVerification?: boolean }> {
  const key = `rl:fail:acct:${hashAccountIdentifier(email)}`;
  const store = storeOverride || resolveStore();

  if (!storeOverride && store.name === "postgres") {
    try {
      const db = await import("./db");
      const res = await db.query(
        `INSERT INTO rate_limits (key, points, expire_at, cooldown_until, updated_at)
         VALUES ($1, 1, NOW() + ($2 || ' seconds')::interval, NULL, NOW())
         ON CONFLICT (key) DO UPDATE
         SET points = CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END,
             expire_at = CASE WHEN rate_limits.expire_at < NOW() THEN NOW() + ($2 || ' seconds')::interval ELSE rate_limits.expire_at END,
             cooldown_until = CASE
               WHEN (CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END) <= 3 THEN NULL
               WHEN (CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END) = 4 THEN NOW() + INTERVAL '2 seconds'
               WHEN (CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END) = 5 THEN NOW() + INTERVAL '4 seconds'
               WHEN (CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END) = 6 THEN NOW() + INTERVAL '8 seconds'
               WHEN (CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END) = 7 THEN NOW() + INTERVAL '16 seconds'
               WHEN (CASE WHEN rate_limits.expire_at < NOW() THEN 1 ELSE rate_limits.points + 1 END) = 8 THEN NOW() + INTERVAL '32 seconds'
               ELSE NOW() + INTERVAL '60 seconds'
             END,
             updated_at = NOW()
         RETURNING points,
                   GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expire_at - NOW()))))::int AS retry_after,
                   GREATEST(0, CEIL(EXTRACT(EPOCH FROM (COALESCE(cooldown_until, NOW()) - NOW()))))::int AS backoff_secs`,
        [key, windowSeconds]
      );
      if (res.rows && res.rows.length > 0) {
        const points = Number(res.rows[0].points) || 1;
        const backoffSeconds = Number(res.rows[0].backoff_secs) || 0;
        const isAllowed = points < limit;
        if (backoffSeconds > 0) {
          logRateLimitSecurityEvent("AUTH_BACKOFF_TRIGGERED", { key, failedAttempts: points, backoffSeconds });
        }
        return {
          isAllowed,
          remaining: Math.max(0, limit - points),
          retryAfter: isAllowed ? backoffSeconds : Math.max(backoffSeconds, Number(res.rows[0].retry_after) || windowSeconds),
          totalPoints: points,
          backoffSeconds,
          requiresVerification: points > 10,
        };
      }
    } catch (err) {
      return await handleStoreError("postgres", "record login failure", key, err, false, fallbackToMemory, limit, windowSeconds);
    }
  }

  try {
    const { points, retryAfter } = await store.increment(key, windowSeconds);
    const backoffSeconds = getExponentialBackoffSeconds(points);
    const now = Date.now();
    memoryCooldownMap.set(key, {
      points,
      cooldownUntil: backoffSeconds > 0 ? now + backoffSeconds * 1000 : 0,
      expireAt: now + windowSeconds * 1000,
    });
    const isAllowed = points < limit;
    return {
      isAllowed,
      remaining: Math.max(0, limit - points),
      retryAfter: isAllowed ? backoffSeconds : Math.max(backoffSeconds, retryAfter),
      totalPoints: points,
      backoffSeconds,
      requiresVerification: points > 10,
    };
  } catch (err: unknown) {
    return await handleStoreError(store.name, "record login failure", key, err, false, fallbackToMemory, limit, windowSeconds);
  }
}

export async function recordLoginSuccess(
  email: string,
  storeOverride?: IRateLimitStore
): Promise<void> {
  const key = `rl:fail:acct:${hashAccountIdentifier(email)}`;
  const store = storeOverride || resolveStore();

  try {
    await store.reset(key);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[RateLimit] Error resetting failure for ${key}:`, msg);
  }

  memoryCooldownMap.delete(key);
  try {
    await memoryFallbackStore.reset(key);
  } catch {
    // ignore
  }
}
