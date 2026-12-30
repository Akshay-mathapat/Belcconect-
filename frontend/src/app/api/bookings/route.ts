import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query, getClient } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { normalizeIndianPhone } from "@/lib/validations";
import { throttledExpireStaleBookings, lazyExpireUserBookings } from "@/lib/bookingExpiry";
import { sendPushToUser } from "@/lib/pushNotifications";
import { isSlotAllowedBySchedule } from "@/lib/providerSchedule";
import { enforcePolicyRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rateLimit";

// Helper to map DB row to Frontend Booking type
function mapRowToBooking(row: any) {
  return {
    id: row.id,
    customerId: row.customer_id,
    customerName: row.customer_name || "Customer",
    customerPhone: "",
    customerPhoto: row.customer_photo || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80",
    serviceName: row.service_name,
    category: row.category,
    date: row.date,
    time: row.time,
    address: row.destination_address || row.address || "No address provided",
    workDescription: row.work_description || "",
    status: row.status,
    providerName: row.provider_name || "Service Provider",
    providerId: row.provider_id || null,
    uploadedImages: [],
    rating: row.rating,
    reviewComment: row.review_comment || "",
    cancellationReason: row.cancellation_reason || null,
    cancellationNote: row.cancellation_note || null,
    cancelledBy: row.cancelled_by || null,
    cancelledAt: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null,
    serviceAddressId: row.service_address_id || null,
    destinationLatitude: row.destination_latitude != null ? parseFloat(row.destination_latitude) : null,
    destinationLongitude: row.destination_longitude != null ? parseFloat(row.destination_longitude) : null,
    destinationPlaceId: row.destination_place_id || null,
    destinationAddress: row.destination_address || null,
    destinationLandmark: row.destination_landmark || null,
    destinationInstructions: row.destination_instructions || null,
    providerCurrentLatitude: row.provider_current_latitude != null ? parseFloat(row.provider_current_latitude) : null,
    providerCurrentLongitude: row.provider_current_longitude != null ? parseFloat(row.provider_current_longitude) : null,
    providerLocationUpdatedAt: row.provider_location_updated_at ? new Date(row.provider_location_updated_at).toISOString() : null,
    acceptedAt: row.accepted_at ? new Date(row.accepted_at).toISOString() : null,
    arrivedAt: row.arrived_at ? new Date(row.arrived_at).toISOString() : null,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    expiredAt: row.expired_at ? new Date(row.expired_at).toISOString() : null,
    noShowAt: row.no_show_at ? new Date(row.no_show_at).toISOString() : null,
    noShowType: row.no_show_type || null,
    noShowReason: row.no_show_reason || null,
    noShowReportedBy: row.no_show_reported_by || null,
    visitingCharge: 250,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString()
  };
}

export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser || !authUser.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = authUser.userId;

    // Trigger throttled lazy auto-expiry sweep across server instance (at most once per 60s)
    await throttledExpireStaleBookings().catch(() => {});
    // Trigger lazy auto-expiry sweep on pending bookings for this user
    await lazyExpireUserBookings(userId).catch(() => {});

    // Retrieve bookings strictly for this specific customer or provider
    let bookingsRes;
    try {
      bookingsRes = await query(
        `SELECT 
          b.id, 
          b.customer_id, 
          b.provider_id, 
          b.provider_name,
          b.service_name, 
          b.category, 
          b.date, 
          b.time, 
          b.work_description,
          b.status, 
          b.rating,
          b.review_comment,
          b.cancellation_reason,
          b.cancellation_note,
          b.cancelled_by,
          b.cancelled_at,
          b.created_at,
          b.service_address_id,
          b.destination_latitude,
          b.destination_longitude,
          b.destination_place_id,
          b.destination_address,
          b.destination_landmark,
          b.destination_instructions,
          b.provider_current_latitude,
          b.provider_current_longitude,
          b.provider_location_updated_at,
          b.accepted_at,
          b.arrived_at,
          b.started_at,
          b.completed_at,
          b.expired_at,
          b.no_show_at,
          b.no_show_type,
          b.no_show_reason,
          b.no_show_reported_by,
          COALESCE(c.name, sp_cust.name, 'Customer') AS customer_name,
          COALESCE(c.phone, sp_cust.phone, '') AS customer_phone,
          COALESCE(c.avatar, sp_cust.avatar, 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80') AS customer_photo,
          COALESCE(b.destination_address, addr.text, 'No address provided') AS address
        FROM bookings b
        LEFT JOIN customers c ON b.customer_id = c.id
        LEFT JOIN service_providers sp_cust ON b.customer_id = sp_cust.id
        LEFT JOIN (
          SELECT DISTINCT ON (user_id) user_id, text 
          FROM addresses 
          ORDER BY user_id, created_at ASC
        ) addr ON b.customer_id = addr.user_id
        WHERE b.customer_id = $1 OR b.provider_id = $1
        ORDER BY b.created_at DESC NULLS LAST, b.id DESC`,
        [userId]
      );
    } catch (queryErr: any) {
      // If lifecycle columns from migration 030 do not exist yet, safely fallback
      if (queryErr?.code === "42703" || queryErr?.message?.includes("accepted_at")) {
        console.warn("[Bookings] Lifecycle columns missing, using fallback query with NULL lifecycle timestamps");
        bookingsRes = await query(
          `SELECT 
            b.id, 
            b.customer_id, 
            b.provider_id, 
            b.provider_name,
            b.service_name, 
            b.category, 
            b.date, 
            b.time, 
            b.status, 
            b.rating,
            b.review_comment,
            b.cancellation_reason,
            b.cancellation_note,
            b.cancelled_by,
            b.cancelled_at,
            b.created_at,
            b.service_address_id,
            b.destination_latitude,
            b.destination_longitude,
            b.destination_place_id,
            b.destination_address,
            b.destination_landmark,
            b.destination_instructions,
            b.provider_current_latitude,
            b.provider_current_longitude,
            b.provider_location_updated_at,
            NULL::timestamp with time zone AS accepted_at,
            NULL::timestamp with time zone AS arrived_at,
            NULL::timestamp with time zone AS started_at,
            NULL::timestamp with time zone AS completed_at,
            NULL::timestamp with time zone AS expired_at,
            NULL::timestamp with time zone AS no_show_at,
            NULL::character varying AS no_show_type,
            NULL::text AS no_show_reason,
            NULL::character varying AS no_show_reported_by,
            COALESCE(c.name, sp_cust.name, 'Customer') AS customer_name,
            COALESCE(c.phone, sp_cust.phone, '') AS customer_phone,
            COALESCE(c.avatar, sp_cust.avatar, 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80') AS customer_photo,
            COALESCE(b.destination_address, addr.text, 'No address provided') AS address
          FROM bookings b
          LEFT JOIN customers c ON b.customer_id = c.id
          LEFT JOIN service_providers sp_cust ON b.customer_id = sp_cust.id
          LEFT JOIN (
            SELECT DISTINCT ON (user_id) user_id, text 
            FROM addresses 
            ORDER BY user_id, created_at ASC
          ) addr ON b.customer_id = addr.user_id
          WHERE b.customer_id = $1 OR b.provider_id = $1
          ORDER BY b.created_at DESC NULLS LAST, b.id DESC`,
          [userId]
        );
      } else {
        throw queryErr;
      }
    }

    const bookings = bookingsRes.rows.map(mapRowToBooking);
    return NextResponse.json(bookings);
  } catch (error: any) {
    console.error("Error retrieving bookings:", error);
    return NextResponse.json({ error: "Failed to retrieve bookings" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    // 1. Authenticate requester exclusively using centralized auth helper
    const authUser = await getAuthenticatedUser(request);

    if (!authUser || !authUser.userId) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const requesterId = authUser.userId;

    const rateBlocked = await enforcePolicyRateLimit(
      RATE_LIMIT_POLICIES.bookingCreate,
      requesterId,
      "Too many booking requests. Please wait a few minutes before trying again."
    );
    if (rateBlocked) {
      return rateBlocked;
    }

    const body = await request.json().catch(() => ({}));
    const {
      customerId,
      providerId,
      providerName,
      serviceName,
      category,
      date,
      time,
      address,
      serviceAddressId,
      destinationLatitude,
      destinationLongitude,
      destinationPlaceId,
      destinationAddress,
      destinationLandmark,
      destinationInstructions,
      workDescription
    } = body;

    // Enforce that authenticated user ID is used as customer_id (cannot spoof customerId)
    const validCustomerId = requesterId;

    if (customerId && customerId !== requesterId && authUser?.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Cannot create a booking on behalf of another customer" },
        { status: 403 }
      );
    }

    // Require valid Indian mobile number for customer before booking (e.g. Google OAuth signups)
    const custRes = await query("SELECT id, phone FROM customers WHERE id = $1 LIMIT 1", [validCustomerId]);
    let custPhone = custRes.rows[0]?.phone;
    if (!custPhone || custPhone.trim().length === 0 || custPhone.includes("98765 00000")) {
      const payloadPhone = normalizeIndianPhone(body.customerPhone || body.phone);
      if (payloadPhone) {
        await query(
          "UPDATE customers SET phone = $1 WHERE id = $2 AND (phone IS NULL OR phone = '' OR phone LIKE '%98765 00000%')",
          [payloadPhone, validCustomerId]
        );
        custPhone = payloadPhone;
      } else {
        return NextResponse.json(
          {
            error: "A valid 10-digit Indian mobile number is required to make a booking. Please add your phone number.",
            code: "PHONE_REQUIRED"
          },
          { status: 400 }
        );
      }
    }

    if (!providerId || !serviceName || !date) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const cleanDate = typeof date === "string" ? date.trim() : "";
    const cleanTime = typeof time === "string" ? time.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return NextResponse.json({ error: "Invalid booking date format (expected YYYY-MM-DD)." }, { status: 400 });
    }
    const [yr, mo, dy] = cleanDate.split("-").map(Number);
    const parsedCheck = new Date(Date.UTC(yr, mo - 1, dy));
    if (
      parsedCheck.getUTCFullYear() !== yr ||
      parsedCheck.getUTCMonth() !== mo - 1 ||
      parsedCheck.getUTCDate() !== dy
    ) {
      return NextResponse.json({ error: "Invalid calendar date." }, { status: 400 });
    }
    // Compare against current date in IST (Asia/Kolkata)
    const todayIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
    if (cleanDate < todayIst) {
      return NextResponse.json({ error: "Cannot book an appointment in the past." }, { status: 400 });
    }
    if (!cleanTime || cleanTime.length > 60) {
      return NextResponse.json({ error: "A valid appointment time slot is required." }, { status: 400 });
    }

    const cleanWorkDescription = typeof workDescription === "string" ? workDescription.trim() : "";
    if (!cleanWorkDescription) {
      return NextResponse.json(
        { error: "Please describe the work needed for this service." },
        { status: 400 }
      );
    }
    if (cleanWorkDescription.length > 500) {
      return NextResponse.json(
        { error: "Work description must be 500 characters or fewer." },
        { status: 400 }
      );
    }

    // Canonical provider validation: do not trust client-supplied or demo placeholder IDs.
    // A booking must always reference a real service_providers row, otherwise the provider
    // dashboard will never be able to find it by the same provider_id used at login.
    const requestedProviderId = typeof providerId === "string" ? providerId.trim() : "";
    const blockedProviderIds = new Set(["provider-1", "1", "demo-provider", "demo-pro"]);

    if (!requestedProviderId || blockedProviderIds.has(requestedProviderId)) {
      return NextResponse.json(
        { error: "Invalid service provider selection. Please choose a real provider from the marketplace." },
        { status: 400 }
      );
    }

    const validProviderId = requestedProviderId;
    if (validProviderId === requesterId) {
      return NextResponse.json(
        { error: "You cannot book your own service." },
        { status: 400 }
      );
    }
    let authoritativeProviderName = "Service Provider";
    try {
      const proCheck = await query(
        "SELECT id, name, is_available, verification_status FROM service_providers WHERE id = $1 LIMIT 1",
        [validProviderId]
      );
      if (proCheck.rows.length === 0) {
        return NextResponse.json({ error: "Invalid service provider account" }, { status: 400 });
      }
      if (proCheck.rows[0].verification_status !== "verified") {
        return NextResponse.json(
          { error: "This service provider has not been verified yet and cannot accept bookings." },
          { status: 400 }
        );
      }
      if (!proCheck.rows[0].is_available) {
        return NextResponse.json(
          { error: "This provider is currently unavailable for new bookings. Please select another service provider." },
          { status: 409 }
        );
      }
      authoritativeProviderName = String(proCheck.rows[0].name || "Service Provider").trim();
    } catch (e: unknown) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid service provider account" }, { status: 400 });
    }

    // Validate destination coordinates strictly if supplied (-90 <= lat <= 90, -180 <= lng <= 180)
    let validDestLat: number | null = null;
    let validDestLng: number | null = null;

    if (destinationLatitude !== undefined && destinationLatitude !== null && destinationLatitude !== "") {
      const nLat = Number(destinationLatitude);
      if (!Number.isFinite(nLat) || nLat < -90 || nLat > 90) {
        return NextResponse.json({ error: "Invalid destination latitude coordinate (-90 to 90)" }, { status: 400 });
      }
      validDestLat = nLat;
    }

    if (destinationLongitude !== undefined && destinationLongitude !== null && destinationLongitude !== "") {
      const nLng = Number(destinationLongitude);
      if (!Number.isFinite(nLng) || nLng < -180 || nLng > 180) {
        return NextResponse.json({ error: "Invalid destination longitude coordinate (-180 to 180)" }, { status: 400 });
      }
      validDestLng = nLng;
    }

    let snapServiceAddressId: string | null = null;
    let snapDestLat: number | null = validDestLat;
    let snapDestLng: number | null = validDestLng;
    let snapDestPlaceId: string | null = destinationPlaceId || null;
    let snapDestAddress: string = destinationAddress || address || "No address provided";
    let snapDestLandmark: string | null = destinationLandmark || null;
    let snapDestInstructions: string | null = destinationInstructions || null;

    const cleanServiceAddressId =
      typeof serviceAddressId === "string"
        ? serviceAddressId.trim()
        : "";

    if (cleanServiceAddressId) {
      const addressResult = await query(
        `SELECT
           id,
           user_id,
           text,
           latitude,
           longitude,
           place_id,
           landmark,
           delivery_instructions
         FROM addresses
         WHERE id = $1
           AND user_id = $2
         LIMIT 1`,
        [cleanServiceAddressId, validCustomerId]
      );

      if (addressResult.rows.length === 0) {
        return NextResponse.json(
          { error: "Invalid service address" },
          { status: 400 }
        );
      }

      const savedAddress = addressResult.rows[0];

      let savedLat: number | null = null;
      let savedLng: number | null = null;

      if (
        savedAddress.latitude !== null &&
        savedAddress.latitude !== undefined &&
        savedAddress.latitude !== ""
      ) {
        const parsedLat = Number(savedAddress.latitude);

        if (
          !Number.isFinite(parsedLat) ||
          parsedLat < -90 ||
          parsedLat > 90
        ) {
          return NextResponse.json(
            { error: "Saved service address has invalid latitude" },
            { status: 400 }
          );
        }

        savedLat = parsedLat;
      }

      if (
        savedAddress.longitude !== null &&
        savedAddress.longitude !== undefined &&
        savedAddress.longitude !== ""
      ) {
        const parsedLng = Number(savedAddress.longitude);

        if (
          !Number.isFinite(parsedLng) ||
          parsedLng < -180 ||
          parsedLng > 180
        ) {
          return NextResponse.json(
            { error: "Saved service address has invalid longitude" },
            { status: 400 }
          );
        }

        savedLng = parsedLng;
      }

      snapServiceAddressId = cleanServiceAddressId;
      snapDestLat = savedLat;
      snapDestLng = savedLng;
      snapDestPlaceId = savedAddress.place_id || null;
      snapDestAddress =
        savedAddress.text ||
        destinationAddress ||
        address ||
        "No address provided";
      snapDestLandmark = savedAddress.landmark || null;
      snapDestInstructions =
        savedAddress.delivery_instructions || null;
    }

    // Verify selected provider offers the requested service & retrieve authoritative service/category
    let authoritativeServiceName = String(serviceName).trim();
    let finalCategory = typeof category === "string" && category.trim() ? category.trim().toLowerCase() : "general";
    const requestedServiceId = typeof body.serviceId === "string" ? body.serviceId.trim() : "";

    const providerServicesRes = await query(
      `SELECT id, name, category FROM services WHERE provider_id = $1 AND is_available IS NOT FALSE`,
      [validProviderId]
    );
    if (providerServicesRes.rows.length > 0) {
      const needle = authoritativeServiceName.toLowerCase();
      const matchedService = providerServicesRes.rows.find((s: any) => {
        if (requestedServiceId && String(s.id) === requestedServiceId) return true;
        const sName = String(s.name || "").trim().toLowerCase();
        const sCat = String(s.category || "").trim().toLowerCase();
        return sName === needle || sCat === needle || sName.includes(needle) || needle.includes(sName);
      });
      if (!matchedService) {
        return NextResponse.json(
          { error: "Selected provider does not offer the requested service." },
          { status: 400 }
        );
      }
      authoritativeServiceName = String(matchedService.name || authoritativeServiceName);
      finalCategory = String(matchedService.category || finalCategory);
    } else {
      const lowerName = authoritativeServiceName.toLowerCase();
      if (lowerName.includes("electric") || lowerName.includes("fan") || lowerName.includes("wiring") || lowerName.includes("switch")) {
        finalCategory = "electrical";
      } else if (lowerName.includes("plumb") || lowerName.includes("leak") || lowerName.includes("pipe") || lowerName.includes("tap") || lowerName.includes("water")) {
        finalCategory = "plumbing";
      } else if (lowerName.includes("clean") || lowerName.includes("dust") || lowerName.includes("sofa") || lowerName.includes("sweep") || lowerName.includes("maid")) {
        finalCategory = "cleaning";
      } else if (lowerName.includes("ac ") || lowerName.includes("air condition") || lowerName.includes("filter")) {
        finalCategory = "ac repair";
      }
    }

    const rawIdemKey = request.headers.get("x-idempotency-key") || body.idempotencyKey;
    const cleanIdempotencyKey =
      typeof rawIdemKey === "string" && rawIdemKey.trim().length > 0
        ? rawIdemKey.trim().slice(0, 128)
        : null;

    // Transactional booking creation with advisory lock + idempotency
    const client = await getClient();
    let bookingId = "";
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `booking:${validProviderId}:${cleanDate}:${cleanTime.toLowerCase()}`
      ]);

      // Re-verify provider availability and working schedule inside transaction
      let scheduleCheckRow: any = null;
      await client.query("SAVEPOINT booking_sched_col_check");
      try {
        const schedRes = await client.query(
          `SELECT is_available, weekly_schedule, unavailable_dates, special_hours
           FROM service_providers WHERE id = $1 LIMIT 1`,
          [validProviderId]
        );
        await client.query("RELEASE SAVEPOINT booking_sched_col_check");
        scheduleCheckRow = schedRes.rows[0];
      } catch (schedErr: any) {
        if (schedErr?.code === "42703") {
          await client.query("ROLLBACK TO SAVEPOINT booking_sched_col_check");
          await client.query("RELEASE SAVEPOINT booking_sched_col_check");
          console.warn(
            "[BOOKINGS_SCHEMA_WARN] Provider schedule columns missing (apply migration 041_provider_schedules.sql); falling back to is_available."
          );
          const fallbackRes = await client.query(
            "SELECT is_available FROM service_providers WHERE id = $1 LIMIT 1",
            [validProviderId]
          );
          scheduleCheckRow = fallbackRes.rows[0];
        } else {
          throw schedErr;
        }
      }
      if (!scheduleCheckRow?.is_available) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "This provider is currently unavailable for new bookings. Please select another service provider." },
          { status: 409 }
        );
      }
      const scheduleAllowed = isSlotAllowedBySchedule(
        scheduleCheckRow?.weekly_schedule
          ? {
              weeklySchedule: scheduleCheckRow.weekly_schedule,
              unavailableDates: scheduleCheckRow.unavailable_dates || [],
              specialHours: scheduleCheckRow.special_hours || {}
            }
          : null,
        cleanDate,
        cleanTime
      );
      if (!scheduleAllowed.allowed) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: scheduleAllowed.reason }, { status: 409 });
      }

      if (cleanIdempotencyKey) {
        const idemRes = await client.query(
          `SELECT id, provider_id, date, time, service_name FROM bookings WHERE customer_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [validCustomerId, cleanIdempotencyKey]
        );
        if (idemRes.rows.length > 0) {
          const prev = idemRes.rows[0];
          const matchesRequest =
            String(prev.provider_id) === validProviderId &&
            String(prev.date) === cleanDate &&
            String(prev.time || "").trim().toLowerCase() === cleanTime.toLowerCase() &&
            String(prev.service_name || "").trim().toLowerCase() === authoritativeServiceName.toLowerCase();

          await client.query("ROLLBACK");
          if (!matchesRequest) {
            return NextResponse.json(
              { error: "Idempotency key has already been used for a different booking request." },
              { status: 409 }
            );
          }

          const existingBookingRes = await query(
            `SELECT b.*, c.name AS customer_name, c.phone AS customer_phone, c.avatar AS customer_photo,
                    COALESCE(b.destination_address, 'No address provided') AS address
             FROM bookings b LEFT JOIN customers c ON b.customer_id = c.id
             WHERE b.id = $1 LIMIT 1`,
            [prev.id]
          );
          return NextResponse.json({
            success: true,
            idempotentReplay: true,
            booking: mapRowToBooking(existingBookingRes.rows[0])
          });
        }
      }

      const existingCheck = await client.query(
        `SELECT id FROM bookings
         WHERE date = $1
           AND LOWER(TRIM(time)) = LOWER($2)
           AND provider_id = $3
           AND (status IS NULL OR LOWER(status) NOT IN ('cancelled', 'rejected', 'declined', 'expired', 'providernoshow', 'customernoshow', 'completed'))
         LIMIT 1`,
        [cleanDate, cleanTime, validProviderId]
      );

      if (existingCheck.rows.length > 0) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "This time slot has already been booked. Please select a different timing." },
          { status: 409 }
        );
      }

      const seqRes = await client.query("SELECT nextval('booking_number_seq') AS n");
      bookingId = `B-${seqRes.rows[0].n}`;

      const insertRes = await client.query(
        `INSERT INTO bookings (
          id, customer_id, provider_id, provider_name, service_name, category,
          date, time, status, work_description, service_address_id, destination_latitude, destination_longitude,
          destination_place_id, destination_address, destination_landmark, destination_instructions, idempotency_key
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
        RETURNING id`,
        [
          bookingId,
          validCustomerId,
          validProviderId,
          authoritativeProviderName,
          authoritativeServiceName,
          finalCategory,
          cleanDate,
          cleanTime,
          "Requested",
          cleanWorkDescription,
          snapServiceAddressId,
          snapDestLat,
          snapDestLng,
          snapDestPlaceId,
          snapDestAddress,
          snapDestLandmark,
          snapDestInstructions,
          cleanIdempotencyKey
        ]
      );

      if (insertRes.rowCount !== 1) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Booking creation failed" }, { status: 503 });
      }

      await client.query("COMMIT");
    } catch (txErr: any) {
      await client.query("ROLLBACK").catch(() => {});
      if (txErr?.code === "23505") {
        return NextResponse.json(
          { error: "This time slot has already been booked. Please select a different timing." },
          { status: 409 }
        );
      }
      if (txErr?.code === "42703" || txErr?.code === "42P01") {
        console.error(
          "[BOOKINGS_SCHEMA_ERROR] Mandatory booking schema columns or tables are missing (apply migration 040_booking_concurrency_and_idempotency.sql):",
          txErr?.message || txErr
        );
        return NextResponse.json(
          { error: "Booking service is temporarily unavailable while a system update is being completed. Please try again shortly." },
          { status: 503 }
        );
      }
      throw txErr;
    } finally {
      client.release();
    }

    // Auto-create a brand new clean conversation for this booking
    const convId = `conv-${bookingId}`;
    await query(
      `INSERT INTO conversations (id, customer_id, provider_id, booking_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [convId, validCustomerId, validProviderId, bookingId]
    ).catch((e) => console.warn("Failed to pre-create conversation for booking:", e));

    const insertedRes = await query(
      `SELECT 
        b.id, 
        b.customer_id, 
        b.provider_id, 
        b.provider_name,
        b.service_name, 
        b.category, 
        b.date, 
        b.time, 
        b.work_description,
        b.status, 
        b.rating,
        b.review_comment,
        b.created_at,
        b.service_address_id,
        b.destination_latitude,
        b.destination_longitude,
        b.destination_place_id,
        b.destination_address,
        b.destination_landmark,
        b.destination_instructions,
        c.name AS customer_name,
        c.phone AS customer_phone,
        c.avatar AS customer_photo,
        COALESCE(b.destination_address, addr.text, 'No address provided') AS address
      FROM bookings b
      LEFT JOIN customers c ON b.customer_id = c.id
      LEFT JOIN (
        SELECT DISTINCT ON (user_id) user_id, text 
        FROM addresses 
        ORDER BY user_id, created_at ASC
      ) addr ON b.customer_id = addr.user_id
      WHERE b.id = $1`,
      [bookingId]
    );

    const bookingObj = mapRowToBooking(insertedRes.rows[0]);

    const customerDisplayName = insertedRes.rows[0]?.customer_name || "Customer";
    const providerNotifId = `notif-p-${bookingId}-${Date.now()}`;
    const customerNotifId = `notif-c-${bookingId}-${Date.now()}`;

    // Create In-App Notification for Service Provider
    await query(
      `INSERT INTO notifications (id, user_id, type, title, body, booking_id, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, FALSE, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        providerNotifId,
        validProviderId,
        "NEW_BOOKING",
        "🔔 New Customer Booking!",
        `${customerDisplayName} booked ${serviceName} for ${date} at ${time || "10:00 AM"}.`,
        bookingId
      ]
    ).catch((e) => console.warn("Failed to create provider notification:", e));

    // Create In-App Notification for Customer
    await query(
      `INSERT INTO notifications (id, user_id, type, title, body, booking_id, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, FALSE, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        customerNotifId,
        validCustomerId,
        "BOOKING_CONFIRMED",
        "Booking Request Placed",
        `Your booking for ${serviceName} on ${date} is placed.`,
        bookingId
      ]
    ).catch((e) => console.warn("Failed to create customer notification:", e));

    // Non-blocking Web / FCM Push to Provider
    sendPushToUser(validProviderId, {
      title: "🔔 New Customer Booking!",
      body: `${customerDisplayName} booked ${serviceName} for ${date}.`,
      data: {
        type: "new_booking",
        bookingId,
        serviceName,
        date,
        time: time || "10:00 AM"
      }
    }).catch(() => {});

    return NextResponse.json({ success: true, booking: bookingObj });
  } catch (error: any) {
    console.error("Error creating booking:", error);
    return NextResponse.json({ error: "Could not create booking" }, { status: 500 });
  }
}
