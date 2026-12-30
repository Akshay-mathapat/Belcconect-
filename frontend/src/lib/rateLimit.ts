import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import {
  InMemoryStore,
  UpstashRedisStore,
  PostgresRateLimitStore,
  setPostgresQueryFn,
  memoryFallbackStore,
  resolveStore,
  getClientIp,
  normalizeIpAddress,
  hashAccountIdentifier,
  logRateLimitSecurityEvent,
  checkIpRateLimit,
  checkUserRateLimit,
  checkEmailRateLimit,
  checkAccountCooldown,
  recordLoginFailure,
  recordLoginSuccess,
} from "./rateLimitCore";
import { RATE_LIMIT_POLICIES, type RateLimitPolicy } from "./rateLimitConfig";

// Initialize PostgreSQL store with the DB query runner
setPostgresQueryFn(query);

export interface RateLimitResult {
  isAllowed: boolean;
  remaining: number;
  retryAfter: number;
  totalPoints: number;
  serviceUnavailable?: boolean;
}

export interface IRateLimitStore {
  name: string;
  increment(key: string, windowSeconds: number): Promise<{ points: number; retryAfter: number }>;
  reset(key: string): Promise<void>;
  get(key: string): Promise<{ points: number; retryAfter: number }>;
}

export {
  InMemoryStore,
  UpstashRedisStore,
  PostgresRateLimitStore,
  memoryFallbackStore,
  resolveStore,
  getClientIp,
  normalizeIpAddress,
  hashAccountIdentifier,
  logRateLimitSecurityEvent,
  checkIpRateLimit,
  checkUserRateLimit,
  checkEmailRateLimit,
  checkAccountCooldown,
  recordLoginFailure,
  recordLoginSuccess,
  RATE_LIMIT_POLICIES,
};

export function buildRateLimitExceededResponse(
  retryAfter: number,
  limit: number,
  customMessage?: string
): NextResponse {
  const safeRetry = Math.max(1, Math.ceil(retryAfter || 1));
  const msg = customMessage || `Too many requests. Please try again in ${safeRetry} second(s).`;
  return NextResponse.json(
    {
      success: false,
      code: "RATE_LIMIT_EXCEEDED",
      message: msg,
      error: msg,
      retryAfter: safeRetry,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(safeRetry),
        "X-RateLimit-Limit": String(limit),
        "X-RateLimit-Remaining": "0",
      },
    }
  );
}

export function buildRateLimitUnavailableResponse(): NextResponse {
  const msg = "Service temporarily unavailable. Please try again shortly.";
  return NextResponse.json(
    {
      success: false,
      code: "RATE_LIMIT_UNAVAILABLE",
      message: msg,
      error: msg,
      retryAfter: 60,
    },
    {
      status: 503,
      headers: {
        "Retry-After": "60",
      },
    }
  );
}

/**
 * Enforces a centralized RateLimitPolicy for IP, user, or pair keys.
 */
export async function enforcePolicyRateLimit(
  policy: RateLimitPolicy,
  subject: Request | string,
  customMessage?: string
): Promise<NextResponse | null> {
  const res =
    policy.keyStrategy === "ip"
      ? await checkIpRateLimit(
          subject,
          policy.maxRequests,
          policy.windowSeconds,
          undefined,
          policy.id,
          policy.failClosed,
          policy.fallbackToMemory
        )
      : await checkUserRateLimit(
          typeof subject === "string" ? subject : getClientIp(subject),
          policy.maxRequests,
          policy.windowSeconds,
          undefined,
          policy.failClosed,
          policy.fallbackToMemory,
          policy.id
        );

  if (res.serviceUnavailable) {
    logRateLimitSecurityEvent("RATE_LIMIT_STORE_FAILURE", { policy: policy.id });
    return buildRateLimitUnavailableResponse();
  }

  if (!res.isAllowed) {
    logRateLimitSecurityEvent("RATE_LIMIT_VIOLATION", {
      policy: policy.id,
      retryAfter: res.retryAfter,
    });
    return buildRateLimitExceededResponse(res.retryAfter, policy.maxRequests, customMessage);
  }

  return null;
}

/**
 * Compatibility wrapper for endpoints using checkRateLimit(request, limit, windowMs).
 */
export async function checkRateLimit(
  request: Request,
  limit: number = 120,
  windowMs: number = 60 * 1000,
  prefix?: string,
  failClosed: boolean = false
): Promise<{
  isAllowed: boolean;
  remaining: number;
  limit: number;
  resetTime: number;
  response?: NextResponse;
}> {
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  let routePrefix = prefix;
  if (!routePrefix && request && typeof request.url === "string") {
    try {
      const url = new URL(request.url);
      routePrefix = url.pathname.replace(/^\/api\//, "").replace(/[^a-zA-Z0-9_\-]/g, "_");
    } catch {
      // Fallback if URL parsing is unavailable
    }
  }

  const result = await checkIpRateLimit(
    request,
    limit,
    windowSeconds,
    undefined,
    routePrefix,
    failClosed,
    !failClosed
  );

  if (result.serviceUnavailable) {
    logRateLimitSecurityEvent("RATE_LIMIT_STORE_FAILURE", { route: routePrefix || "unknown" });
    return {
      isAllowed: false,
      remaining: 0,
      limit,
      resetTime: Date.now() + 60_000,
      response: buildRateLimitUnavailableResponse(),
    };
  }

  if (!result.isAllowed) {
    logRateLimitSecurityEvent("RATE_LIMIT_VIOLATION", {
      route: routePrefix || "unknown",
      retryAfter: result.retryAfter,
    });
    return {
      isAllowed: false,
      remaining: 0,
      limit,
      resetTime: Date.now() + result.retryAfter * 1000,
      response: buildRateLimitExceededResponse(result.retryAfter, limit),
    };
  }

  return {
    isAllowed: true,
    remaining: result.remaining,
    limit,
    resetTime: Date.now() + windowSeconds * 1000,
  };
}

export function resetRateLimit(): void {
  memoryFallbackStore.clear();
}

