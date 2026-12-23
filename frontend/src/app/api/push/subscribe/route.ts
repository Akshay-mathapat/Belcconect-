import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";

const subscribeRateMap = new Map<string, number[]>();

function isRateLimited(key: string, maxRequests = 20, windowMs = 60_000): boolean {
  const now = Date.now();
  const timestamps = (subscribeRateMap.get(key) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxRequests) {
    subscribeRateMap.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  subscribeRateMap.set(key, timestamps);
  return false;
}

function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const csrfError = await assertCsrfOrigin(req);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    const userId = authUser.userId;
    if (isRateLimited(`sub:${userId}`)) {
      return NextResponse.json({ error: "Too many subscription requests. Please try again later." }, { status: 429 });
    }

    const body = await req.json();
    const { subscription } = body;

    if (!subscription || !isValidPushEndpoint(subscription.endpoint) || !subscription.keys) {
      return NextResponse.json(
        { error: "Valid HTTPS push subscription object is required" },
        { status: 400 }
      );
    }

    const { endpoint, keys } = subscription;
    const { p256dh, auth } = keys;

    if (
      typeof p256dh !== "string" ||
      typeof auth !== "string" ||
      p256dh.length < 16 ||
      p256dh.length > 512 ||
      auth.length < 8 ||
      auth.length > 256
    ) {
      return NextResponse.json({ error: "Valid subscription p256dh and auth keys are required" }, { status: 400 });
    }

    const subId = `sub-${Date.now()}-${Math.floor(Math.random() * 8999 + 1000)}`;

    await query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
       ON CONFLICT (endpoint) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         updated_at = NOW()`,
      [subId, userId, endpoint, p256dh, auth]
    );

    return NextResponse.json({ success: true, message: "Push subscription saved successfully" });
  } catch (error: any) {
    console.error("[Push Subscribe API Error]:", error);
    return NextResponse.json({ error: "Failed to save push subscription" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const csrfError = await assertCsrfOrigin(req);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    const userId = authUser.userId;
    if (isRateLimited(`unsub:${userId}`)) {
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const endpoint = body?.endpoint;

    if (!isValidPushEndpoint(endpoint)) {
      return NextResponse.json({ error: "Valid HTTPS subscription endpoint is required" }, { status: 400 });
    }

    await query(
      `DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`,
      [endpoint, userId]
    );

    return NextResponse.json({ success: true, message: "Push subscription removed successfully" });
  } catch (error: any) {
    console.error("[Push Unsubscribe API Error]:", error);
    return NextResponse.json({ error: "Failed to remove push subscription" }, { status: 500 });
  }
}
