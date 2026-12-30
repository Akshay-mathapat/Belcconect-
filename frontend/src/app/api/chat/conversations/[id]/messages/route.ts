import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { sendPushToUser } from "@/lib/pushNotifications";
import { getInternalApiSecret } from "@/lib/internalSecret";
import { getSignalingUrl } from "@/lib/signalingUrl";
import { enforcePolicyRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rateLimit";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser || !authUser.userId) {
      return NextResponse.json(
        { error: "Unauthorized: Missing authentication session" },
        { status: 401 }
      );
    }

    const { id: conversationId } = await params;

    if (!conversationId) {
      return NextResponse.json({ error: "Missing conversationId" }, { status: 400 });
    }

    // Verify conversation existence and participant authorization
    const convRes = await query(
      "SELECT id, customer_id, provider_id FROM conversations WHERE id = $1 LIMIT 1",
      [conversationId]
    );

    if (convRes.rows.length === 0) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const conv = convRes.rows[0];
    const isCustomer = authUser.userId === conv.customer_id;
    const isProvider = authUser.userId === conv.provider_id;
    const isParticipant = isCustomer || isProvider;

    if (!isParticipant) {
      return NextResponse.json(
        { error: "Forbidden: You are not an authorized participant in this conversation" },
        { status: 403 }
      );
    }

    const msgBlocked = await enforcePolicyRateLimit(
      RATE_LIMIT_POLICIES.chatMessage,
      authUser.userId,
      "You are sending messages too quickly. Please slow down."
    );
    if (msgBlocked) {
      return msgBlocked;
    }

    const messagesResult = await query(
      `SELECT * FROM messages 
       WHERE conversation_id = $1 AND (is_deleted_from_ui IS FALSE OR is_deleted_from_ui IS NULL)
       ORDER BY created_at ASC`,
      [conversationId]
    );

    // Filter active messages within 24 hours for disappearing message behavior
    const twentyFourHoursAgo = Date.now() - 24 * 60 * 60 * 1000;
    const activeMessages = messagesResult.rows.filter((msg) => {
      const msgTime = new Date(msg.created_at).getTime();
      return msgTime >= twentyFourHoursAgo;
    }).map((msg) => ({
      id: msg.id,
      conversationId: msg.conversation_id,
      senderId: msg.sender_id,
      senderRole: msg.sender_role,
      body: msg.body || "",
      mediaUrl: msg.media_url || null,
      locationUrl: msg.location_url || null,
      latitude: msg.latitude ? Number(msg.latitude) : null,
      longitude: msg.longitude ? Number(msg.longitude) : null,
      messageType: msg.message_type || "text",
      readAt: msg.read_at,
      createdAt: msg.created_at
    }));

    return NextResponse.json(activeMessages);
  } catch (error) {
    console.error("GET messages error:", error);
    return NextResponse.json({ error: "Failed to fetch messages" }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const csrfError = await assertCsrfOrigin(req);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser || !authUser.userId) {
      return NextResponse.json(
        { error: "Unauthorized: Missing authentication session" },
        { status: 401 }
      );
    }

    const { id: conversationId } = await params;

    if (!conversationId) {
      return NextResponse.json({ error: "conversationId is required" }, { status: 400 });
    }

    // Verify conversation existence and participant authorization
    const convRes = await query(
      "SELECT id, customer_id, provider_id FROM conversations WHERE id = $1 LIMIT 1",
      [conversationId]
    );

    if (convRes.rows.length === 0) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const conv = convRes.rows[0];
    const isCustomer = authUser.userId === conv.customer_id;
    const isProvider = authUser.userId === conv.provider_id;
    const isParticipant = isCustomer || isProvider;

    if (!isParticipant) {
      return NextResponse.json(
        { error: "Forbidden: You are not an authorized participant in this conversation" },
        { status: 403 }
      );
    }

    const msgBlocked = await enforcePolicyRateLimit(
      RATE_LIMIT_POLICIES.chatMessage,
      authUser.userId,
      "You are sending messages too quickly. Please slow down."
    );
    if (msgBlocked) {
      return msgBlocked;
    }

    const body = await req.json().catch(() => ({}));
    const { text, mediaUrl, locationUrl, latitude, longitude, messageType } = body;

    // Sender identity is strictly derived from the authenticated session
    const senderId = authUser.userId;

    const rawText = text ?? body.body;
    const messageBody = typeof rawText === "string" ? rawText : "";

    if (!messageBody.trim() && !mediaUrl && !locationUrl && latitude == null && longitude == null) {
      return NextResponse.json({ error: "Message content, media, or location is required" }, { status: 400 });
    }

    // Deduplication check: if socket emit inserted this message in the last 5 seconds, return existing
    const existingMsg = await query(
      `SELECT * FROM messages 
       WHERE conversation_id = $1 AND sender_id = $2 AND body = $3 
         AND created_at > NOW() - INTERVAL '5 seconds'
       LIMIT 1`,
      [conversationId, senderId, messageBody]
    );

    if (existingMsg.rows.length > 0) {
      return NextResponse.json(existingMsg.rows[0], { status: 200 });
    }

    const messageId = `msg-${Date.now()}-${Math.floor(Math.random() * 8999 + 1000)}`;
    const role = isCustomer ? "customer" : "provider";

    const result = await query(
      `INSERT INTO messages (id, conversation_id, sender_id, sender_role, body, media_url, location_url, latitude, longitude, message_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        messageId,
        conversationId,
        senderId,
        role,
        messageBody,
        mediaUrl || null,
        locationUrl || null,
        latitude || null,
        longitude || null,
        messageType || "text"
      ]
    );

    await query("UPDATE conversations SET updated_at = NOW() WHERE id = $1", [conversationId]);

    const savedMsg = result.rows[0];

    // Trigger background socket broadcast to signaling server
    try {
      const signalingUrl = getSignalingUrl();
      // DO NOT FALL BACK TO ANY DEFAULT VALUE, EMPTY STRING INCLUDED, FOR A SECRET USED IN AN AUTHORIZATION OR SIGNATURE CHECK — FAIL STARTUP INSTEAD.
      const internalSecret = getInternalApiSecret();
      if ((!internalSecret || internalSecret.length < 32) && typeof window === "undefined") {
        throw new Error("FATAL: INTERNAL_API_SECRET (or SIGNALING_INTERNAL_SECRET) environment variable is missing or shorter than 32 characters.");
      }
      fetch(`${signalingUrl}/api/chat/broadcast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: internalSecret,
          conversationId,
          event: "chat:receive_message",
          payload: savedMsg
        })
      }).catch(() => {});
    } catch (e) {}

    // Trigger background Web Push notification to recipient
    try {
      const peerId = (conv.customer_id === senderId) ? conv.provider_id : conv.customer_id;
      if (peerId) {
        sendPushToUser(peerId, {
          title: "New Message 💬",
          body: messageBody || (messageType === "location" ? "📍 Shared Location" : "📷 Photo Attachment"),
          data: {
            type: "chat:message",
            conversationId,
            url: `/?conversationId=${conversationId}`
          }
        }).catch(() => {});
      }
    } catch (e) {}

    return NextResponse.json(savedMsg, { status: 201 });
  } catch (error) {
    console.error("POST message error:", error);
    return NextResponse.json({ error: "Failed to send message" }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const csrfError = await assertCsrfOrigin(req);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(req);

    if (!authUser || !authUser.userId) {
      return NextResponse.json(
        { error: "Unauthorized: Missing authentication session" },
        { status: 401 }
      );
    }

    const { id: conversationId } = await params;

    if (!conversationId) {
      return NextResponse.json(
        { error: "Missing conversationId" },
        { status: 400 }
      );
    }

    const convRes = await query(
      "SELECT id, customer_id, provider_id FROM conversations WHERE id = $1 LIMIT 1",
      [conversationId]
    );

    if (convRes.rows.length === 0) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      );
    }

    const conv = convRes.rows[0];

    const isParticipant =
      authUser.userId === conv.customer_id ||
      authUser.userId === conv.provider_id;

    if (!isParticipant) {
      return NextResponse.json(
        {
          error:
            "Forbidden: You are not an authorized participant in this conversation"
        },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => ({}));

    const messageId =
      typeof body.messageId === "string"
        ? body.messageId.trim()
        : "";

    if (!messageId) {
      return NextResponse.json(
        { error: "messageId is required" },
        { status: 400 }
      );
    }

    const result = await query(
      `UPDATE messages
       SET is_deleted_from_ui = TRUE
       WHERE id = $1
         AND sender_id = $2
         AND conversation_id = $3
         AND (is_deleted_from_ui IS FALSE OR is_deleted_from_ui IS NULL)
       RETURNING id`,
      [messageId, authUser.userId, conversationId]
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: "Message not found" },
        { status: 404 }
      );
    }

    // Best-effort realtime notification.
    // PostgreSQL remains authoritative for deletion.
    try {
      const signalingUrl = getSignalingUrl();
      const internalSecret = getInternalApiSecret();

      if (internalSecret) {
        fetch(
          `${signalingUrl}/api/chat/broadcast`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              secret: internalSecret,
              conversationId,
              event: "chat:message_deleted",
              payload: {
                messageId,
                conversationId
              }
            })
          }
        ).catch(() => {});
      }
    } catch {}

    return NextResponse.json(
      {
        success: true,
        messageId
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("DELETE message error:", error);

    return NextResponse.json(
      { error: "Failed to delete message" },
      { status: 500 }
    );
  }
}