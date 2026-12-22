import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { generateLiveKitToken } from "@/lib/livekitToken";
import {
  createCallRecord,
  getActiveCallForBooking,
  getActiveEnquiryCall,
  getCallHistoryForUser,
  getUserRateLimitCount,
  autoExpireStaleCalls,
  checkUserBusy,
  updateCallStatus
} from "@/lib/calls";
import { sendCallSignal } from "@/lib/socketSignaling";
import { callSignaling } from "@/lib/callSignaling";
import { getAuthenticatedUser } from "@/lib/jwt";
import { sendPushToUser, sendCallPushWakeUp } from "@/lib/pushNotifications";

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    // 1. Fire-and-forget background cleanup of stale calls (non-blocking)
    void (async () => {
      try {
        const expired = await autoExpireStaleCalls(45);
        for (const call of expired) {
          sendCallSignal({ type: "call:missed", call }).catch((err) =>
            console.error("[Call API] Missed call signal failed:", err)
          );
          callSignaling.emitCallEvent({ type: "call:missed", call, timestamp: Date.now() });
        }
      } catch (e) {
        console.error("[Call API] Error in background autoExpireStaleCalls:", e);
      }
    })();

    // 2. Authenticate user from JWT session token
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Please log in to start a voice call" },
        { status: 401 }
      );
    }

    const authenticatedUserId = authUser.userId;
    const body = await request.json();
    const { bookingId, providerId, serviceName } = body;

    if (!bookingId && !providerId) {
      return NextResponse.json({ error: "bookingId or providerId is required" }, { status: 400 });
    }

    const maxCallsPerHour = process.env.NODE_ENV === "production" ? 20 : 1000;

    // Pre-booking enquiry call flow (no bookingId yet)
    if (!bookingId && providerId) {
      if (providerId === authenticatedUserId) {
        return NextResponse.json({ error: "You cannot call yourself" }, { status: 400 });
      }

      const [recentCallCount, providerRes] = await Promise.all([
        getUserRateLimitCount(authenticatedUserId, 1),
        query(
          `SELECT id, name, is_available FROM service_providers WHERE id = $1`,
          [providerId]
        ).catch(() => ({ rows: [] }))
      ]);

      if (recentCallCount >= maxCallsPerHour) {
        return NextResponse.json(
          { error: `Call rate limit exceeded. Maximum ${maxCallsPerHour} call attempts per hour.` },
          { status: 429 }
        );
      }

      if (providerRes.rows.length === 0) {
        return NextResponse.json({ error: "Service provider not found" }, { status: 404 });
      }

      const receiverId = providerRes.rows[0].id as string;
      const [isReceiverBusy, existingCall] = await Promise.all([
        checkUserBusy(receiverId),
        getActiveEnquiryCall(authenticatedUserId, receiverId)
      ]);

      if (isReceiverBusy) {
        const busyCallRecord = await createCallRecord(authenticatedUserId, receiverId, null);
        const updatedBusyCall = await updateCallStatus(busyCallRecord.id, "BUSY");
        if (updatedBusyCall) {
          sendCallSignal({ type: "call:busy", targetUserId: authenticatedUserId, call: updatedBusyCall }).catch(() => {});
        }
        return NextResponse.json(
          { error: "User is currently on another call.", status: "BUSY" },
          { status: 409 }
        );
      }

      if (existingCall) {
        let existingLivekit = null;
        if (existingCall.status === "ACCEPTED" || existingCall.status === "CONNECTED") {
          existingLivekit = await generateLiveKitToken(existingCall.id, authenticatedUserId).catch(() => null);
        }
        return NextResponse.json({
          success: true,
          call: existingCall,
          livekit: existingLivekit,
          message: "Existing active call session retrieved"
        });
      }

      const callRecord = await createCallRecord(authenticatedUserId, receiverId, null);
      const ringingCallRecord = (await updateCallStatus(callRecord.id, "RINGING")) || callRecord;

      sendCallSignal({
        type: "call:ring",
        targetUserId: receiverId,
        call: ringingCallRecord
      }).catch(() => {});

      callSignaling.emitCallEvent({
        type: "call:ring",
        call: ringingCallRecord,
        timestamp: Date.now()
      });

      const enquiryLabel = serviceName ? `${serviceName} Enquiry` : "Service Enquiry";
      sendPushToUser(receiverId, {
        title: "Incoming Enquiry Call 📞",
        body: `A customer is calling to enquire about ${serviceName || "your service"}`,
        data: {
          type: "call:incoming",
          callId: ringingCallRecord.id,
          url: `/?activeCall=true&callId=${ringingCallRecord.id}`
        }
      }).catch(() => {});

      sendCallPushWakeUp(receiverId, {
        type: "incoming_call",
        callId: ringingCallRecord.id,
        bookingId: "",
        callerName: ringingCallRecord.callerName || "Customer",
        serviceName: enquiryLabel
      }).catch(() => {});

      const callerLiveKit = await generateLiveKitToken(ringingCallRecord.id, actualCallerIdSafe(authenticatedUserId)).catch(() => null);

      return NextResponse.json({
        success: true,
        call: ringingCallRecord,
        livekit: callerLiveKit
      });
    }

    function actualCallerIdSafe(id: string) {
      return id;
    }

    // 3. Parallel Execution: Rate limit count & Booking lookup DB queries
    const [recentCallCount, bookingRes] = await Promise.all([
      getUserRateLimitCount(authenticatedUserId, 1),
      query(
        `SELECT id, customer_id, provider_id, status, service_name
         FROM bookings 
         WHERE id = $1`,
        [bookingId]
      ).catch((e) => {
        console.warn("Database booking lookup error:", e);
        return { rows: [] };
      })
    ]);

    if (recentCallCount >= maxCallsPerHour) {
      return NextResponse.json(
        { error: `Call rate limit exceeded. Maximum ${maxCallsPerHour} call attempts per hour.` },
        { status: 429 }
      );
    }

    const booking = bookingRes.rows.length > 0 ? bookingRes.rows[0] : null;

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    // 4. Authorization Check: Strict exact match with booking customer or provider ID
    const isCustomer = authenticatedUserId === booking.customer_id;
    const isProvider = authenticatedUserId === booking.provider_id;

    if (!isCustomer && !isProvider) {
      return NextResponse.json(
        { error: "Forbidden: You are not authorized to make a call for this booking" },
        { status: 403 }
      );
    }

    const actualCallerId = authenticatedUserId;
    
    // Determine target receiver ID (the opposite participant in the booking)
    const receiverId = isCustomer ? booking.provider_id : booking.customer_id;

    if (!receiverId || receiverId === actualCallerId) {
      return NextResponse.json({ error: "Receiver not found for this booking" }, { status: 400 });
    }

    // 5. Verify Booking Status: Allow calls during any active engagement stage
    const statusNorm = (booking.status || "").toLowerCase();
    const disallowedStatuses = ["rejected", "cancelled", "expired", "providernoshow", "customernoshow"];
    if (statusNorm && disallowedStatuses.includes(statusNorm)) {
      return NextResponse.json(
        { error: `Calling unavailable: Booking is ${booking.status}` },
        { status: 400 }
      );
    }

    // 6. Parallel Execution: Receiver Busy Check & Existing Call Session Lookup
    const [isReceiverBusy, existingCall] = await Promise.all([
      checkUserBusy(receiverId),
      getActiveCallForBooking(bookingId)
    ]);

    if (isReceiverBusy) {
      const busyCallRecord = await createCallRecord(actualCallerId, receiverId, bookingId);
      const updatedBusyCall = await updateCallStatus(busyCallRecord.id, "BUSY");
      if (updatedBusyCall) {
        sendCallSignal({ type: "call:busy", targetUserId: actualCallerId, call: updatedBusyCall }).catch((err) =>
          console.error("[Call API] Busy signal dispatch error:", err)
        );
      }
      return NextResponse.json(
        { error: "User is currently on another call.", status: "BUSY" },
        { status: 409 }
      );
    }

    if (existingCall) {
      let existingLivekit = null;
      if (existingCall.status === "ACCEPTED" || existingCall.status === "CONNECTED") {
        existingLivekit = await generateLiveKitToken(bookingId, actualCallerId).catch(() => null);
      }
      return NextResponse.json({
        success: true,
        call: existingCall,
        livekit: existingLivekit,
        message: "Existing active call session retrieved"
      });
    }

    // 7. Create Call Record & Transition to RINGING in Postgres
    const callRecord = await createCallRecord(actualCallerId, receiverId, bookingId);
    const ringingCallRecord = (await updateCallStatus(callRecord.id, "RINGING")) || callRecord;
    console.log(`[CALL_TRACE] callId=${ringingCallRecord.id} stage=created`);

    // 8. Fire-and-forget Socket.IO signaling broadcast (non-blocking)
    sendCallSignal({
      type: "call:ring",
      targetUserId: receiverId,
      call: ringingCallRecord
    }).catch((err) => {
      console.error("[Call API] Ring signal dispatch error:", err);
    });
    console.log(`[CALL_TRACE] callId=${ringingCallRecord.id} stage=socket_invite_sent targetUserId=${receiverId}`);

    callSignaling.emitCallEvent({
      type: "call:ring",
      call: ringingCallRecord,
      timestamp: Date.now()
    });

    // 8b. Trigger Web Push Notification to receiver (non-blocking)
    // 8b. Trigger Web Push & Native Android Push Wake-Up to receiver (non-blocking)
    const callerName = isProvider ? (booking.provider_name || "Service Partner") : "Customer";
    sendPushToUser(receiverId, {
      title: "Incoming Voice Call 📞",
      body: `Incoming call from ${callerName} for ${booking.service_name || "BelConnect Service"}`,
      data: {
        type: "call:incoming",
        callId: ringingCallRecord.id,
        bookingId,
        url: `/?activeCall=true&callId=${ringingCallRecord.id}`
      }
    }).catch((err: any) => console.error("[Call API] Web Push dispatch error:", err));
    sendCallPushWakeUp(receiverId, {
      type: "incoming_call",
      callId: ringingCallRecord.id,
      bookingId,
      callerName,
      serviceName: booking.service_name || "BelConnect Service"
    }).catch((err: any) => console.error("[Call API] Call Push dispatch error:", err));
    console.log(`[CALL_TRACE] callId=${ringingCallRecord.id} stage=fcm_sent targetUserId=${receiverId}`);

    const callerLiveKit = await generateLiveKitToken(bookingId, actualCallerId).catch((err) => {
      console.error("[Call API] LiveKit token generation error:", err);
      return null;
    });

    // 9. Immediate response to caller client (<50ms)
    return NextResponse.json({
      success: true,
      call: ringingCallRecord,
      livekit: callerLiveKit
    });
  } catch (error: any) {
    console.error("Error initiating call:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Invalid or missing authentication session" }, { status: 401 });
    }

    const history = await getCallHistoryForUser(authUser.userId);
    return NextResponse.json({ success: true, calls: history });
  } catch (error: any) {
    console.error("Error fetching call history:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
