import { NextResponse } from "next/server";
import { getCallById } from "@/lib/calls";
import { generateLiveKitToken } from "@/lib/livekitToken";
import { getAuthenticatedUser } from "@/lib/jwt";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: callId } = await params;
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication session" }, { status: 401 });
    }

    const userId = authUser.userId;
    const call = await getCallById(callId);
    if (!call) {
      return NextResponse.json({ error: "Call not found" }, { status: 404 });
    }

    if (userId !== call.callerId && userId !== call.receiverId) {
      return NextResponse.json({ error: "Forbidden: You are not authorized to view this call" }, { status: 403 });
    }

    let livekit = null;
    if (call.status === "ACCEPTED" || call.status === "CONNECTED") {
      livekit = await generateLiveKitToken(call.bookingId || call.id, userId);
    }

    return NextResponse.json({
      success: true,
      call,
      livekit
    });
  } catch (error: any) {
    console.error("Error getting call details:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
