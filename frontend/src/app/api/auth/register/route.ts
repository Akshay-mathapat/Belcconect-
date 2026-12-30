import { assertCsrfOrigin } from "@/lib/csrf";
import crypto from "crypto";
import { NextResponse } from "next/server";
import { query, hashPassword } from "@/lib/db";
import { signJwtToken } from "@/lib/jwt";
import { enforcePolicyRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rateLimit";
import { parseAndValidate, registerSchema, normalizeIndianPhone } from "@/lib/validations";
import { createSession, setSessionCookie, UserRole } from "@/lib/session";

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  // 1. Rate Limiting Check (Max 5 attempts per 5 minutes, fail-closed)
  const ipBlocked = await enforcePolicyRateLimit(RATE_LIMIT_POLICIES.authRegister, request);
  if (ipBlocked) {
    return ipBlocked;
  }

  try {
    // 2. Strict Zod Schema Validation
    const validation = await parseAndValidate(request, registerSchema);
    if (validation.response) {
      return validation.response;
    }

    const { email, password, name, phone, role, avatar } = validation.data;

    const cleanEmail = email.trim().toLowerCase();

    // Normalise and strictly validate Indian phone number
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone) {
      return NextResponse.json(
        { error: "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9." },
        { status: 400 }
      );
    }

    // Check if email already exists in any table in PostgreSQL
    const custCheck = await query("SELECT id FROM customers WHERE email = $1", [cleanEmail]);
    const provCheck = await query("SELECT id FROM service_providers WHERE email = $1", [cleanEmail]);
    const empCheck = await query("SELECT id FROM job_providers WHERE email = $1", [cleanEmail]);

    if (custCheck.rows.length > 0 || provCheck.rows.length > 0 || empCheck.rows.length > 0) {
      return NextResponse.json(
        { error: "An account with this email address already exists. Please login instead." },
        { status: 409 }
      );
    }

    // Check if phone number is already registered across customers, providers, or job providers
    const phoneCheck = await query(
      `SELECT id FROM customers WHERE phone = $1
       UNION ALL
       SELECT id FROM service_providers WHERE phone = $1
       UNION ALL
       SELECT id FROM job_providers WHERE phone = $1
       LIMIT 1`,
      [normalizedPhone]
    );

    if (phoneCheck.rows.length > 0) {
      return NextResponse.json(
        { error: "This mobile number is already registered to an account. Please use another number or sign in." },
        { status: 409 }
      );
    }

    // Safe UUID generation using crypto.randomUUID()
    const userId = crypto.randomUUID();
    const hashedPassword = await hashPassword(password);
    const defaultAvatar = avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(name || cleanEmail)}`;

    let targetTable = "customers";
    if (role === "provider") targetTable = "service_providers";
    if (role === "job_provider") targetTable = "job_providers";

    await query(
      `INSERT INTO ${targetTable} (id, email, name, phone, avatar, password_hash, account_status${
        role === "provider" ? ", verification_status, is_verified" : ""
      }) VALUES ($1, $2, $3, $4, $5, $6, 'active'${role === "provider" ? ", 'pending', FALSE" : ""})`,
      [
        userId,
        cleanEmail,
        name || cleanEmail.split("@")[0],
        normalizedPhone,
        defaultAvatar,
        hashedPassword
      ]
    );

    const userRes = await query(`SELECT id, email, name, phone, avatar FROM ${targetTable} WHERE id = $1`, [userId]);
    const userObj: Record<string, any> = { ...userRes.rows[0], role };
    userObj.addresses = [];
    userObj.bookings = [];

    if (role === "provider") {
      userObj.isVerified = false;
      userObj.verificationStatus = "pending";
      userObj.kycStatus = "Pending";
    }

    // Create server-side session in PostgreSQL
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const userAgent = request.headers.get("user-agent") || null;
    const clientType = request.headers.get("x-client-type") === "android" ? "android" : "web";

    const session = await createSession({
      userId: userObj.id,
      role: userObj.role as UserRole,
      ip,
      user_agent: userAgent,
      client: clientType
    });

    // Dual-issuance: legacy JWT if AUTH_ISSUE_LEGACY_JWT is true (default true)
    const issueLegacy = process.env.AUTH_ISSUE_LEGACY_JWT !== "false";
    let token = "";
    if (issueLegacy) {
      token = signJwtToken({
        userId: userObj.id,
        email: userObj.email,
        role: userObj.role,
        name: userObj.name
      });
    }

    const response = NextResponse.json({
      success: true,
      user: userObj,
      ...(issueLegacy ? { token } : {}),
      sessionId: session.sessionId
    });

    // Legacy cookie support during transition
    if (issueLegacy && token) {
      response.cookies.set("auth_token", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 3600,
        path: "/"
      });
    }

    // Set server-side session cookie (__Host-session)
    // Must be set after response.cookies.set to prevent Next.js from overwriting headers
    setSessionCookie(response.headers, session.rawToken, userObj.role as UserRole);

    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    return response;
  } catch (error: unknown) {
    console.error("Error in register API:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
