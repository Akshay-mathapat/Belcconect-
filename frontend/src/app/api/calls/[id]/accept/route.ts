import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { getCallById, acceptCall } from "@/lib/calls";
import { generateLiveKitToken } from "@/lib/livekitToken";
import { sendCallSignal } from "@/lib/socketSignaling";
import { callSignaling } from "@/lib/callSignaling";
import { getAuthenticatedUser } from "@/lib/jwt";

export const runtime = "nodejs";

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

    const call = await getCallById(callId);
    if (!call) {
      return NextResponse.json({ error: "Call not found" }, { status: 404 });
    }

    // Authorization: strict recipient match
    const isReceiver = call.receiverId === authUser.userId;

    if (!isReceiver) {
      return NextResponse.json({ error: "Forbidden: Only the call receiver can accept this call" }, { status: 403 });
    }

    // Idempotent recovery if already ACCEPTED or CONNECTED by this receiver
    if (call.status === "ACCEPTED" || call.status === "CONNECTED") {
      const roomKey = call.bookingId || call.id;
      const [callerLiveKit, receiverLiveKit] = await Promise.all([
        generateLiveKitToken(roomKey, call.callerId),
        generateLiveKitToken(roomKey, call.receiverId)
      ]);
      const currentLiveKit = authUser.userId === call.callerId ? callerLiveKit : receiverLiveKit;

      // Ensure caller and receiver get signals even on idempotent re-accept
      Promise.all([
        sendCallSignal({
          type: "call:accept",
          targetUserId: call.callerId,
          call,
          livekit: callerLiveKit
        }),
        sendCallSignal({
          type: "call:accept",
          targetUserId: call.receiverId,
          call,
          livekit: receiverLiveKit
        })
      ]).catch((err) => {
        console.error("[Accept API] Idempotent signal relay failed:", err);
      });

      console.log(`[CALL_ACCEPT] callId=${callId} dbStatus=${call.status} updateResult=accepted`);
      return NextResponse.json({
        success: true,
        call,
        livekit: currentLiveKit,
        idempotent: true
      });
    }

    // Atomic conditional status update: only transition if still INITIATED or RINGING
    const acceptResult = await acceptCall(callId);
    if (!acceptResult.success || !acceptResult.call) {
      console.warn(`[CALL_ACCEPT_RACE] Failed to accept call ${callId}: ${acceptResult.error}`);
      return NextResponse.json(
        { error: acceptResult.error || "Failed to update call status", call: acceptResult.call },
        { status: 409 }
      );
    }

    const updatedCall = acceptResult.call;
    const roomKey = updatedCall.bookingId || updatedCall.id;

    const [callerLiveKit, receiverLiveKit] = await Promise.all([
      generateLiveKitToken(roomKey, updatedCall.callerId),
      generateLiveKitToken(roomKey, updatedCall.receiverId)
    ]);

    // Non-blocking fire-and-forget signal broadcast to caller and receiver
    Promise.all([
      sendCallSignal({
        type: "call:accept",
        targetUserId: updatedCall.callerId,
        call: updatedCall,
        livekit: callerLiveKit
      }),
      sendCallSignal({
        type: "call:accept",
        targetUserId: updatedCall.receiverId,
        call: updatedCall,
        livekit: receiverLiveKit
      })
    ]).catch((err) => {
      console.error("[Accept API] Signal relay failed:", err);
    });

    // Backward compatibility local event emitter
    callSignaling.broadcastToUser(updatedCall.callerId, {
      type: "call:accept",
      call: updatedCall,
      livekit: callerLiveKit,
      timestamp: Date.now()
    });

    callSignaling.broadcastToUser(updatedCall.receiverId, {
      type: "call:accept",
      call: updatedCall,
      livekit: receiverLiveKit,
      timestamp: Date.now()
    });

    const currentLiveKit = authUser.userId === updatedCall.callerId ? callerLiveKit : receiverLiveKit;

    console.log(`[CALL_ACCEPT] callId=${callId} dbStatus=${updatedCall.status} updateResult=accepted`);

    // Immediate fast return to client (<30ms)
    return NextResponse.json({
      success: true,
      call: updatedCall,
      livekit: currentLiveKit
    });
  } catch (error: any) {
    console.error("Error accepting call:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
