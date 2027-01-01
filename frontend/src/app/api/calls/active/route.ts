import { NextResponse } from "next/server";
import { getActiveCallForUser } from "@/lib/calls";
import { generateLiveKitToken } from "@/lib/livekitToken";
import { getAuthenticatedUser } from "@/lib/jwt";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ activeCall: null, call: null });
    }

    const userId = authUser.userId;
    const call = await getActiveCallForUser(userId);
    if (!call) {
      return NextResponse.json({ activeCall: null, call: null });
    }

    let livekit = null;
    if (call.status === "ACCEPTED" || call.status === "CONNECTED") {
      try {
        livekit = await generateLiveKitToken(call.id, userId);
      } catch (tokenErr) {
        console.warn("[active/route] Failed to generate LiveKit token for user:", tokenErr);
      }
    }

    return NextResponse.json({
      success: true,
      call,
      livekit
    });
  } catch (error: any) {
    console.error("[active/route] Temporary error fetching active call:", error?.message || error);
    return NextResponse.json({ error: "Temporary call status error" }, { status: 503 });
  }
}
