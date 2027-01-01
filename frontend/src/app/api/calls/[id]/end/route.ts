import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { getCallById, updateCallStatus, type CallEndReason, type CallParticipantRole } from "@/lib/calls";
import { deleteLiveKitRoom } from "@/lib/livekitToken";
import { sendCallSignal } from "@/lib/socketSignaling";
import { callSignaling } from "@/lib/callSignaling";
import { getAuthenticatedUser } from "@/lib/jwt";
import { sendCallPushWakeUp } from "@/lib/pushNotifications";

const TERMINAL_STATUSES = ["ENDED", "REJECTED", "CANCELLED", "MISSED", "FAILED"];

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const { id: callId } = await params;
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication session" }, { status: 401 });
    }
    console.log(`[CALL-END] authenticated user=${authUser.userId}`);

    const call = await getCallById(callId);
    if (!call) {
      return NextResponse.json({ error: "Call not found" }, { status: 404 });
    }
    console.log(`[CALL-END] call found id=${call.id} status=${call.status}`);

    if (authUser.userId !== call.receiverId && authUser.userId !== call.callerId) {
      return NextResponse.json({ error: "Forbidden: You are not a participant in this call" }, { status: 403 });
    }

    // Idempotent: If already in a terminal state, return current record without error
    if (TERMINAL_STATUSES.includes(call.status)) {
      return NextResponse.json({
        success: true,
        call,
        alreadyEnded: true
      });
    }

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      // Body is optional
    }

    // Determine status transition & reason
    let newStatus: any = "ENDED";
    let reason: CallEndReason = (body.reason as CallEndReason) || "ended";

    if (call.status === "INITIATED" || call.status === "RINGING") {
      if (authUser.userId === call.callerId) {
        newStatus = "CANCELLED";
        reason = "cancelled";
      } else {
        newStatus = "MISSED";
        reason = "missed";
      }
    }

    let endedByRole: CallParticipantRole = "customer";

    if (authUser.userId === call.customerId) {
      endedByRole = "customer";
    } else if (authUser.userId === call.providerId) {
      endedByRole = "provider";
    } else if (authUser.userId === call.callerId) {
      endedByRole = "customer";
    } else if (authUser.userId === call.receiverId) {
      endedByRole = "provider";
    }

const endedByName =
  authUser.userId === call.callerId
    ? (call.callerName || (endedByRole === "customer" ? "Customer" : "Service Provider"))
    : (call.receiverName || (endedByRole === "customer" ? "Customer" : "Service Provider"));

    const updatedCall = await updateCallStatus(callId, newStatus, {
      endReason: reason,
      endedByUserId: authUser.userId,
      endedByRole
    });

    if (!updatedCall) {
      return NextResponse.json({ error: "Failed to end call" }, { status: 500 });
    }
    console.log(`[CALL-END] DB terminal update success callId=${callId} status=${newStatus} reason=${reason}`);
    void deleteLiveKitRoom(updatedCall.id);

    const endedAt = updatedCall.endedAt || new Date().toISOString();
    await sendCallSignal({
  type: "call:ended",
  targetUserIds: [updatedCall.callerId, updatedCall.receiverId],
  call: updatedCall,
  reason,
  endedByUserId: authUser.userId,
  endedByRole,
  endedByName,
  endedAt
}).catch((err) =>
  console.error("[End API] Canonical signal relay failed:", err)
);

    callSignaling.emitCallEvent({
      type: "call:ended",
      call: updatedCall,
      reason,
      endedByUserId: authUser.userId,
      endedByRole,
      endedByName,
      endedAt,
      timestamp: Date.now()
    });

    // 3. Dismiss Web Push and Native Android Push notification banners for both participants (awaited)
    const pushCancelData = {
      type: "call_ended" as const,
      callId: updatedCall.id,
      bookingId: updatedCall.bookingId,
      reason,
      endedByUserId: authUser.userId,
      endedByRole,
      endedByName,
      endedAt
    };
    await Promise.allSettled([
      sendCallPushWakeUp(updatedCall.callerId, pushCancelData).catch(() => {}),
      sendCallPushWakeUp(updatedCall.receiverId, pushCancelData).catch(() => {})
    ]);

    return NextResponse.json({
      success: true,
      call: updatedCall
    });
  } catch (error: any) {
    console.error("Error ending call:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
