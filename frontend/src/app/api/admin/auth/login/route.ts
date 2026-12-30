import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query, verifyPassword } from "@/lib/db";
import { signJwtToken } from "@/lib/jwt";
import {
  enforcePolicyRateLimit,
  checkAccountCooldown,
  buildRateLimitExceededResponse,
  buildRateLimitUnavailableResponse,
  recordLoginFailure,
  recordLoginSuccess,
  RATE_LIMIT_POLICIES,
} from "@/lib/rateLimit";
import { createSession, setSessionCookie, getCookieConfig, getRoleSessionLifetimes } from "@/lib/session";

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    // 1. Strict rate limiting on admin login (max 5 requests per 15 minutes, fail-closed)
    const ipBlocked = await enforcePolicyRateLimit(RATE_LIMIT_POLICIES.adminLogin, request);
    if (ipBlocked) {
      return ipBlocked;
    }

    const body = await request.json().catch(() => ({}));
    const { email, password } = body;

    if (!email || typeof email !== "string" || !password || typeof password !== "string") {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    const cooldown = await checkAccountCooldown(`admin:${cleanEmail}`, true);
    if (cooldown.serviceUnavailable) {
      return buildRateLimitUnavailableResponse();
    }
    if (cooldown.inCooldown || cooldown.failedAttempts >= RATE_LIMIT_POLICIES.adminLogin.maxRequests) {
      return buildRateLimitExceededResponse(
        cooldown.retryAfter || 60,
        RATE_LIMIT_POLICIES.adminLogin.maxRequests
      );
    }

    // 2. Query admin user from admins table
    const result = await query(
      "SELECT id, email, password_hash FROM public.admins WHERE LOWER(email) = LOWER($1)",
      [cleanEmail]
    );

    if (result.rows.length === 0) {
      await recordLoginFailure(`admin:${cleanEmail}`);
      return NextResponse.json(
        { error: "Invalid administrator credentials." },
        { status: 401 }
      );
    }

    const admin = result.rows[0];

    // 3. Verify password using Argon2 helper
    const isValid = await verifyPassword(password, admin.password_hash);
    if (!isValid) {
      await recordLoginFailure(`admin:${cleanEmail}`);
      return NextResponse.json(
        { error: "Invalid administrator credentials." },
        { status: 401 }
      );
    }

    await recordLoginSuccess(`admin:${cleanEmail}`);

    // 4. Create server-side admin session in PostgreSQL with graceful fallback
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const userAgent = request.headers.get("user-agent") || null;
    const issueLegacy = process.env.AUTH_ISSUE_LEGACY_JWT !== "false";

    let session: { sessionId: string; rawToken: string; expiresAt: Date; absoluteExpiresAt: Date } | null = null;
    try {
      session = await createSession({
        userId: admin.id,
        role: "admin",
        ip,
        user_agent: userAgent,
        device_label: "Admin Portal",
        client: "web"
      });
    } catch (sessionErr: any) {
      console.error(
        `[ADMIN_LOGIN_SESSION_ERROR] Failed to create session for admin ${admin.id}:`,
        sessionErr?.message || "Unknown error"
      );
      if (!issueLegacy) {
        return NextResponse.json(
          { error: "Authentication service unavailable. Please try again." },
          { status: 503 }
        );
      }
    }

    // 5. Dual-issuance: legacy JWT if AUTH_ISSUE_LEGACY_JWT is true (default true)
    let token = "";
    if (issueLegacy) {
      token = signJwtToken({
        userId: admin.id,
        email: admin.email,
        role: "admin"
      });
    }

    const response = NextResponse.json({
      success: true,
      ...(issueLegacy ? { token } : {}),
      ...(session ? { sessionId: session.sessionId, sessionToken: session.rawToken } : {}),
      admin: {
        id: admin.id,
        email: admin.email,
        role: "admin"
      }
    });

    // Legacy cookie support during transition (must be set BEFORE setSessionCookie to prevent Next.js overwriting headers)
    if (issueLegacy && token) {
      response.cookies.set("auth_token", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 7 * 24 * 3600
      });
    }

    // Set server-side session cookie (__Host-admin_session) when session was created
    if (session) {
      const { name: adminCookieName, isSecure: adminCookieSecure } = getCookieConfig("admin");
      const { absoluteSeconds: adminAbsoluteSec } = getRoleSessionLifetimes("admin");
      response.cookies.set(adminCookieName, session.rawToken, {
        httpOnly: true,
        secure: adminCookieSecure,
        sameSite: "lax",
        path: "/",
        maxAge: adminAbsoluteSec
      });
      setSessionCookie(response.headers, session.rawToken, "admin");
    }

    return response;
  } catch (error: any) {
    console.error("Admin login error:", error?.message || error);
    return NextResponse.json(
      { error: "Internal server error during authentication." },
      { status: 500 }
    );
  }
}
