import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getCallById } from "@/lib/calls";
import { getAuthenticatedUser } from "@/lib/jwt";
import { generateLiveKitToken } from "@/lib/livekitToken";

export const runtime = "nodejs";

const ACTIVE_MEDIA_STATUSES = new Set(["ACCEPTED", "CONNECTED"]);

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser || !authUser.userId) {
      return NextResponse.json(
        { error: "Unauthorized: Missing or invalid authentication session" },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const cleanCallId = typeof body?.callId === "string" ? body.callId.trim() : "";
    const cleanBookingId = typeof body?.bookingId === "string" ? body.bookingId.trim() : "";

    if (!cleanCallId && !cleanBookingId) {
      return NextResponse.json({ error: "callId is required" }, { status: 400 });
    }

    let call = cleanCallId ? await getCallById(cleanCallId) : null;

    // Backward-compatible lookup by bookingId: only resolve an active call involving this user
    if (!call && cleanBookingId) {
      const res = await query(
        `SELECT id FROM calls
         WHERE booking_id = $1
           AND (caller_id = $2 OR receiver_id = $2)
           AND status IN ('ACCEPTED', 'CONNECTED')
         ORDER BY created_at DESC
         LIMIT 1`,
        [cleanBookingId, authUser.userId]
      );
      if (res.rows.length > 0) {
        call = await getCallById(res.rows[0].id);
      }
    }

    if (!call) {
      return NextResponse.json({ error: "Active call not found" }, { status: 404 });
    }

    const isParticipant = authUser.userId === call.callerId || authUser.userId === call.receiverId;
    if (!isParticipant) {
      return NextResponse.json(
        { error: "Forbidden: You are not authorized to join this call" },
        { status: 403 }
      );
    }

    if (!ACTIVE_MEDIA_STATUSES.has(call.status)) {
      return NextResponse.json(
        { error: `Call is not active (status: ${call.status})`, status: call.status },
        { status: 409 }
      );
    }

    const session = await generateLiveKitToken(call.id, authUser.userId);

    return NextResponse.json({
      success: true,
      callId: call.id,
      serverUrl: session.serverUrl,
      participantToken: session.participantToken,
      roomName: session.roomName,
      identity: session.identity
    });
  } catch (error: any) {
    console.error("[LiveKit Token API] Error generating token:", error);
    return NextResponse.json({ error: "Failed to generate call token" }, { status: 500 });
  }
}
