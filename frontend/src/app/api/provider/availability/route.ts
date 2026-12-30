import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query, getClient } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { validateProviderSchedule, isSlotAllowedBySchedule } from "@/lib/providerSchedule";
import { enforcePolicyRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rateLimit";

/**
 * GET /api/provider/availability
 * Fetch current authenticated provider's availability and verification status.
 */
export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    if (authUser.role !== "provider" && authUser.role !== "admin") {
      return NextResponse.json({ error: "Forbidden: Provider account required" }, { status: 403 });
    }

    const availBlocked = await enforcePolicyRateLimit(
      RATE_LIMIT_POLICIES.providerAvailability,
      authUser.userId,
      "Too many schedule updates. Please wait a moment."
    );
    if (availBlocked) {
      return availBlocked;
    }

    const providerId = authUser.userId;
    let res;
    try {
      res = await query(
        `SELECT id, is_available, is_verified, verification_status, rejection_reason,
                weekly_schedule, unavailable_dates, special_hours, schedule_updated_at
         FROM service_providers WHERE id = $1`,
        [providerId]
      );
    } catch (colErr: unknown) {
      if ((colErr as { code?: string })?.code === "42703") {
        res = await query(
          "SELECT id, is_available, is_verified, verification_status, rejection_reason FROM service_providers WHERE id = $1",
          [providerId]
        );
      } else {
        throw colErr;
      }
    }

    if (res.rows.length === 0) {
      return NextResponse.json({ error: "Provider not found in database" }, { status: 404 });
    }

    const row = res.rows[0];
    const verificationStatus = row.verification_status || "pending";
    const isVerified = verificationStatus === "verified" || row.is_verified === true;
    return NextResponse.json({
      success: true,
      providerId: row.id,
      isAvailable: Boolean(row.is_available),
      isVerified,
      verificationStatus,
      rejectionReason: row.rejection_reason || null,
      weeklySchedule: Array.isArray(row.weekly_schedule) ? row.weekly_schedule : null,
      unavailableDates: Array.isArray(row.unavailable_dates) ? row.unavailable_dates : [],
      specialHours: row.special_hours && typeof row.special_hours === "object" ? row.special_hours : {},
      scheduleUpdatedAt: row.schedule_updated_at || null
    });
  } catch (error: unknown) {
    console.error("Error fetching provider availability from PostgreSQL:", error);
    return NextResponse.json({ error: "Failed to fetch provider availability." }, { status: 500 });
  }
}

/**
 * PATCH /api/provider/availability
 * Update authenticated provider's availability (is_available: true/false).
 * Only the authenticated provider can modify their own status.
 */
export async function PATCH(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    if (authUser.role !== "provider" && authUser.role !== "admin") {
      return NextResponse.json({ error: "Forbidden: Provider account required" }, { status: 403 });
    }

    const availBlocked = await enforcePolicyRateLimit(
      RATE_LIMIT_POLICIES.providerAvailability,
      authUser.userId,
      "Too many schedule updates. Please wait a moment."
    );
    if (availBlocked) {
      return availBlocked;
    }

    const body = await request.json().catch(() => ({}));
    const { isAvailable } = body;

    if (typeof isAvailable !== "boolean") {
      return NextResponse.json(
        { error: "Invalid payload: 'isAvailable' boolean field is required." },
        { status: 400 }
      );
    }

    // Provider ID is derived strictly from authenticated JWT token — never trusted from client body or params
    const providerId = authUser.userId;

    const provCheck = await query(
      "SELECT id, is_verified, verification_status FROM service_providers WHERE id = $1",
      [providerId]
    );

    if (provCheck.rows.length === 0) {
      return NextResponse.json({ error: "Provider account not found in database. Please ensure your provider profile is active." }, { status: 404 });
    }

    // Verification restriction removed - providers can toggle availability freely

    const updateRes = await query(
      `UPDATE service_providers
       SET is_available = $1
       WHERE id = $2
       RETURNING id, is_available, is_verified, verification_status`,
      [isAvailable, providerId]
    );

    if (updateRes.rows.length === 0) {
      return NextResponse.json({ error: "Provider account not found in database. Please ensure your provider profile is active." }, { status: 404 });
    }

    const row = updateRes.rows[0];
    const verificationStatus = row.verification_status || "unverified";
    const isVerified = verificationStatus === "verified";
    return NextResponse.json({
      success: true,
      providerId: row.id,
      isAvailable: Boolean(row.is_available),
      isVerified,
      verificationStatus
    });
  } catch (error: unknown) {
    console.error("Error updating provider availability in PostgreSQL:", error);
    return NextResponse.json({ error: "Failed to update provider availability." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication session" }, { status: 401 });
    }
    if (authUser.role !== "provider" && authUser.role !== "admin") {
      return NextResponse.json({ error: "Forbidden: Provider account required" }, { status: 403 });
    }

    const availBlocked = await enforcePolicyRateLimit(
      RATE_LIMIT_POLICIES.providerAvailability,
      authUser.userId,
      "Too many schedule updates. Please wait a moment."
    );
    if (availBlocked) {
      return availBlocked;
    }

    const body = await request.json().catch(() => ({}));
    const validation = validateProviderSchedule({
      weeklySchedule: body.weeklySchedule,
      unavailableDates: body.unavailableDates ?? [],
      specialHours: body.specialHours ?? {}
    });

    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const providerId = authUser.userId;
    const { weeklySchedule, unavailableDates, specialHours } = validation.data;

    const client = await getClient();
    const warnings: string[] = [];
    let updatedAt: string | null = null;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`schedule:${providerId}`]);

      const updateRes = await client.query(
        `UPDATE service_providers
         SET weekly_schedule = $1::jsonb,
             unavailable_dates = $2::text[],
             special_hours = $3::jsonb,
             schedule_updated_at = CURRENT_TIMESTAMP
         WHERE id = $4
         RETURNING id, schedule_updated_at`,
        [JSON.stringify(weeklySchedule), unavailableDates, JSON.stringify(specialHours), providerId]
      );

      if (updateRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Provider account not found." }, { status: 404 });
      }
      updatedAt = updateRes.rows[0].schedule_updated_at;

      // Warn about active bookings that conflict with the new schedule (never cancel or modify them)
      const activeBookings = await client.query(
        `SELECT id, date, time, service_name FROM bookings
         WHERE provider_id = $1
           AND LOWER(status) IN ('requested', 'pending', 'accepted', 'confirmed', 'ontheway', 'on the way', 'arrived', 'started', 'in progress')`,
        [providerId]
      );

      for (const b of activeBookings.rows) {
        const check = isSlotAllowedBySchedule(
          { weeklySchedule, unavailableDates, specialHours },
          String(b.date || "").slice(0, 10),
          String(b.time || "")
        );
        if (!check.allowed) {
          warnings.push(`Existing booking ${b.id} (${b.date} ${b.time} - ${b.service_name}): ${check.reason}`);
        }
      }

      await client.query("COMMIT");
    } catch (txErr) {
      await client.query("ROLLBACK").catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }

    return NextResponse.json({
      success: true,
      weeklySchedule,
      unavailableDates,
      specialHours,
      scheduleUpdatedAt: updatedAt,
      warnings
    });
  } catch (error: unknown) {
    console.error("Error saving provider schedule:", error);
    return NextResponse.json({ error: "Failed to save provider working schedule." }, { status: 500 });
  }
}
