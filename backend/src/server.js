const crypto = require("crypto");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const { normalizeSecret, getSecretFingerprint } = require("./secretNormalizer");

const backendEnvPath = path.join(__dirname, "../.env");
if (fs.existsSync(backendEnvPath)) {
  require("dotenv").config({ path: backendEnvPath });
}
if (!process.env.JWT_SECRET) {
  const rootEnvPath = path.join(__dirname, "../../.env");
  if (fs.existsSync(rootEnvPath)) {
    require("dotenv").config({ path: rootEnvPath });
  }
}

const JWT_SECRET = normalizeSecret(process.env.JWT_SECRET);
const CANONICAL_INTERNAL_SECRET = normalizeSecret(process.env.INTERNAL_API_SECRET || process.env.SIGNALING_INTERNAL_SECRET);
const SIGNALING_SECRET = CANONICAL_INTERNAL_SECRET;
const INTERNAL_API_SECRET = CANONICAL_INTERNAL_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;
const ALLOWED_ORIGIN = (process.env.ALLOWED_ORIGIN || "").trim();
const PORT = process.env.PORT || process.env.SIGNALING_PORT || 4001;
const NODE_ENV = process.env.NODE_ENV || "development";
const ALLOW_VERCEL_PREVIEWS = process.env.ALLOW_VERCEL_PREVIEWS === "true";
const ALLOW_DEVTUNNELS = process.env.ALLOW_DEVTUNNELS === "true";

// Validate essential environment variables on startup
if (NODE_ENV === "production" && !ALLOWED_ORIGIN) {
  throw new Error("FATAL: ALLOWED_ORIGIN environment variable is required in production (comma-separated list supported).");
}
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error("FATAL: JWT_SECRET environment variable is missing or shorter than 32 characters.");
}
if (!CANONICAL_INTERNAL_SECRET || CANONICAL_INTERNAL_SECRET.length < 32) {
  throw new Error("FATAL: INTERNAL_API_SECRET (or SIGNALING_INTERNAL_SECRET) environment variable is missing or shorter than 32 characters.");
}
if (!DATABASE_URL) {
  throw new Error("FATAL: DATABASE_URL environment variable is missing.");
}

console.log("[Signaling] JWT_SECRET SHA-256 fingerprint: " + getSecretFingerprint(JWT_SECRET));
console.log("[Signaling] SIGNALING_INTERNAL_SECRET SHA-256 fingerprint: " + getSecretFingerprint(SIGNALING_SECRET));
console.log("[Signaling] INTERNAL_API_SECRET SHA-256 fingerprint: " + getSecretFingerprint(INTERNAL_API_SECRET));

const getCorsOrigin = (origin, callback) => {
  if (!origin) return callback(null, true);

  const allowedOrigins = ALLOWED_ORIGIN.split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const cleanOrigin = origin.trim().replace(/\/+$/, "");

  if (allowedOrigins.includes(cleanOrigin)) {
    return callback(null, true);
  }

  if (NODE_ENV !== "production") {
    if (/^http:\/\/localhost(:\d+)?$/.test(cleanOrigin) || /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(cleanOrigin)) {
      return callback(null, true);
    }
    if (ALLOW_DEVTUNNELS && cleanOrigin.endsWith(".devtunnels.ms")) {
      return callback(null, true);
    }
  }

  if (ALLOW_VERCEL_PREVIEWS && /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(cleanOrigin)) {
    return callback(null, true);
  }

  console.warn("[CORS] Blocked origin: " + cleanOrigin);
  callback(new Error("Not allowed by CORS"));
};

const app = express();
app.use(cors({ origin: getCorsOrigin, credentials: true }));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: getCorsOrigin,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true
  },
  allowEIO3: true,
  transports: ["polling", "websocket"]
});

// Database Connection Pool
const { Pool } = require("pg");

const isLocalDbHost = (url) => {
  try {
    const parsed = new URL(url);
    const host = (parsed.hostname || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
};

const useSsl =
  !isLocalDbHost(DATABASE_URL) &&
  (
    NODE_ENV === "production" ||
    DATABASE_URL.includes("render.com") ||
    DATABASE_URL.includes("neon.tech") ||
    DATABASE_URL.includes("supabase") ||
    !DATABASE_URL.includes("localhost")
  );

const caCert = (process.env.DATABASE_CA_CERT || "").trim().replace(/\\n/g, "\n");
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: useSsl
    ? caCert
      ? { ca: caCert, rejectUnauthorized: true }
      : { rejectUnauthorized: false }
    : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

pool.on("error", (err) => {
  console.error("[Signaling Database] Unexpected idle PostgreSQL client error:", err.message);
});

const {
  createSocketAuthMiddleware,
  startRevocationSweepInterval
} = require("./socketAuth");

// Socket.IO Middleware for Authentication: Single-Use Ticket (Primary) + Legacy JWT Fallback
io.use(
  createSocketAuthMiddleware({
    pool,
    jwt,
    jwtSecret: JWT_SECRET,
    acceptLegacy: process.env.SIGNALING_ACCEPT_LEGACY_JWT !== "false"
  })
);

const socketRateMap = new Map();
function checkSocketRateLimit(key, maxEvents, windowMs) {
  const now = Date.now();
  let entry = socketRateMap.get(key);
  if (!entry || now >= entry.expireAt) {
    if (socketRateMap.size > 5000) {
      for (const [k, v] of socketRateMap.entries()) {
        if (now >= v.expireAt) socketRateMap.delete(k);
      }
    }
    entry = { count: 1, expireAt: now + windowMs };
    socketRateMap.set(key, entry);
    return { allowed: true, retryAfter: 0 };
  }
  entry.count += 1;
  if (entry.count > maxEvents) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.expireAt - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

// Periodic Sweep: Disconnect live sockets whose parent session was revoked or expired (default 30s)
const sweepInstance = startRevocationSweepInterval({
  io,
  pool,
  intervalMs: Number(process.env.SESSION_SWEEP_INTERVAL_MS) || 30000
});
const runRevokedSessionDisconnectSweep = sweepInstance.sweepFn;
// Scheduled interval: setInterval(runRevokedSessionDisconnectSweep, 30000);


const getAuthorizedCall = async (callId, userId) => {
  if (!callId || !userId) return null;

  try {
    const result = await pool.query(
  `SELECT
     c.id,
     c.caller_id,
     c.receiver_id,
     c.booking_id,
     c.status,
     b.customer_id,
     b.provider_id
   FROM calls c
   LEFT JOIN bookings b ON b.id = c.booking_id
   WHERE c.id = $1
   LIMIT 1`,
  [callId]
);

    if (result.rows.length === 0) return null;

    const call = result.rows[0];

    if (call.caller_id !== userId && call.receiver_id !== userId) {
      return null;
    }

    return call;
  } catch (error) {
    console.error(
      "[Call Auth] Failed to authorize call participant:",
      error instanceof Error ? error.message : "database error"
    );
    return null;
  }
};

io.on("connection", (socket) => {
  const userId = socket.userId;
  const userRoom = `user:${userId}`;
  socket.join(userRoom);

  console.log(`[Signaling Server] User connected: ${userId} (Socket ID: ${socket.id}, Room: ${userRoom})`);
  console.log(`[SOCKET] authenticated user=${userId}`);
  console.log(`[SOCKET] joined room=${userRoom}`);

    // Allow only an authenticated call participant to join a call session room
  socket.on("call:join_session", async (data) => {
    if (!data || !data.callId) return;

    const authorizedCall = await getAuthorizedCall(data.callId, userId);

    if (!authorizedCall) {
      console.warn(
        `[Call Auth] Unauthorized call room join rejected for user=${userId}`
      );
      return;
    }

    const callRoom = `call:${authorizedCall.id}`;
    socket.join(callRoom);

    console.log(
      `[Signaling Server] Authorized user ${userId} joined room ${callRoom}`
    );
  });

  // Direct client-to-server call signaling event handlers.
  // Participant authorization and participant identities come from PostgreSQL.
  const handleClientCallTermination = async (event, data) => {
    if (!data) return;

    const rawCall = data.call || {};
    const callId = rawCall.id || data.callId;

    if (!callId) return;

    const authorizedCall = await getAuthorizedCall(callId, userId);

    if (!authorizedCall) {
      console.warn(
        `[Call Auth] Unauthorized ${event} rejected for user=${userId}`
      );
      return;
    }

    const callerId = authorizedCall.caller_id;
const receiverId = authorizedCall.receiver_id;

const customerId = authorizedCall.customer_id;
const providerId = authorizedCall.provider_id;

const endedByRole =
  userId === customerId
    ? "customer"
    : userId === providerId
      ? "provider"
      : "unknown";

console.log(
  `[CALL_ROLE] callId=${callId} userId=${userId} customerId=${customerId} providerId=${providerId} callerId=${callerId} receiverId=${receiverId} endedByRole=${endedByRole}`
);

    const isTimeout =
      event === "call:timeout" ||
      event === "call:missed" ||
      data.reason === "timeout";

    const reason =
      data.reason ||
      (event === "call:reject"
        ? "declined"
        : event === "call:cancel"
          ? "cancelled"
          : isTimeout
            ? "timeout"
            : "ended");

    const status =
      reason === "declined"
        ? "REJECTED"
        : reason === "cancelled"
          ? "CANCELLED"
          : isTimeout
            ? "MISSED"
            : "ENDED";

    console.log(
      `[CALL_TIMEOUT] forwarding callId=${callId} event=${event} reason=${reason} from authorized user=${userId}`
    );

    if (callerId) {
  console.log(
    `[CALL_TIMEOUT] target caller room=user:${callerId}`
  );
}

if (receiverId) {
  console.log(
    `[CALL_TIMEOUT] target receiver room=user:${receiverId}`
  );
}
    // Only an authorized call participant can trigger this timeout update.
    if (isTimeout) {
      pool.query(
        `UPDATE calls
         SET status = 'MISSED',
             end_reason = 'timeout',
             ended_at = NOW(),
             duration_seconds = 0
         WHERE id = $1
           AND status IN ('INITIATED', 'RINGING')`,
        [callId]
      ).catch((error) =>
        console.error(
          "[CALL_TIMEOUT] Database update failed in handleClientCallTermination:",
          error.message
        )
      );
    }

    const payload = {
      type: "call:ended",

      call: {
        ...rawCall,
        id: callId,

        // Never trust caller/receiver identities supplied by the client.
        callerId,
        receiverId,

        status
      },

      reason,

      // The authenticated socket is authoritative.
      endedByUserId: userId,
endedByRole,
endedByName: data.endedByName || null,
endedAt: data.endedAt || new Date().toISOString(),
timestamp: data.timestamp || Date.now()
    };

    const targetRooms = [];

if (callerId) {
  targetRooms.push(`user:${callerId}`);
}

if (receiverId) {
  targetRooms.push(`user:${receiverId}`);
}

if (targetRooms.length > 0) {
  io.to(targetRooms).emit("call:ended", payload);
  io.to(targetRooms).emit("call:signal", payload);
  if (event && event !== "call:ended") {
    io.to(targetRooms).emit(event, payload);
  }
}
  };

  socket.on("call:ended", (data) =>
    void handleClientCallTermination("call:ended", data)
  );

  socket.on("call:reject", (data) =>
    void handleClientCallTermination("call:reject", data)
  );

  socket.on("call:end", (data) =>
    void handleClientCallTermination("call:end", data)
  );

  socket.on("call:cancel", (data) =>
    void handleClientCallTermination("call:cancel", data)
  );

  socket.on("call:timeout", (data) =>
    void handleClientCallTermination("call:timeout", data)
  );

  socket.on("call:missed", (data) =>
    void handleClientCallTermination("call:missed", data)
  );

  socket.on("call:accept", async (data) => {
    if (!data) return;

    const rawCall = data.call || {};
    const callId = rawCall.id || data.callId;

    if (!callId) return;

    const authorizedCall = await getAuthorizedCall(callId, userId);

    if (!authorizedCall) {
      console.warn(
        `[Call Auth] Unauthorized call:accept rejected for user=${userId}`
      );
      return;
    }

    // Only the authorized receiver can emit call:accept, and only when PostgreSQL confirms ACCEPTED/CONNECTED
    if (userId !== authorizedCall.receiver_id) {
      console.warn(`[Call Auth] Non-receiver call:accept rejected for user=${userId} callId=${callId}`);
      return;
    }

    if (authorizedCall.status !== "ACCEPTED" && authorizedCall.status !== "CONNECTED") {
      console.warn(
        `[CALL_ACCEPT] Stale or unaccepted call:accept rejected callId=${callId} dbStatus=${authorizedCall.status}`
      );
      return;
    }

    // Participant identities are authoritative from PostgreSQL.
    const callerId = authorizedCall.caller_id;
    const receiverId = authorizedCall.receiver_id;

    console.log(
      `[CALL_ACCEPT] forwarding call:accept callId=${callId} from authorized user=${userId}`
    );

    // Never relay client-supplied LiveKit credentials between participants;
    // each user receives their own server-signed token via /api/signal or /api/livekit/token.
    const { livekit: _ignoredClientToken, ...safeData } = data;
    const payload = {
      ...safeData,

      type: "call:accept",

      call: {
        ...rawCall,
        id: callId,
        callerId,
        receiverId
      }
    };

    const targetRooms = [];

if (callerId) {
  targetRooms.push(`user:${callerId}`);
}

if (receiverId) {
  targetRooms.push(`user:${receiverId}`);
}

if (targetRooms.length > 0) {
  io.to(targetRooms).emit("call:signal", payload);
  io.to(targetRooms).emit("call:accept", payload);
}
  });

  // Client-initiated call invite relay (dual redundancy with /api/signal)
  const handleClientCallInitiate = async (event, data) => {
    if (!data) return;
    const rl = checkSocketRateLimit(`call_init:${userId}`, 5, 60_000);
    if (!rl.allowed) {
      console.warn(`[SECURITY_RATE_LIMIT] event=SOCKET_CALL_SPAM userId=${userId} retryAfter=${rl.retryAfter}`);
      socket.emit("error", { code: "RATE_LIMIT_EXCEEDED", message: "Too many call attempts. Please wait.", retryAfter: rl.retryAfter });
      return;
    }
    const rawCall = data.call || {};
    const callId = rawCall.id || data.callId;
    if (!callId) return;

    const authorizedCall = await getAuthorizedCall(callId, userId);
    if (!authorizedCall) {
      console.warn(`[Call Auth] Unauthorized ${event} rejected for user=${userId}`);
      return;
    }

    const callerId = authorizedCall.caller_id;
    const receiverId = authorizedCall.receiver_id;

    console.log(`[CALL_INITIATE] forwarding ${event} callId=${callId} caller=${callerId} receiver=${receiverId}`);

    const payload = {
      ...data,
      type: "call:ring",
      call: {
        ...rawCall,
        id: callId,
        callerId,
        receiverId
      }
    };

    if (receiverId) {
      io.to(`user:${receiverId}`).emit("call:signal", payload);
      io.to(`user:${receiverId}`).emit("call:ring", payload);
    }
  };

  socket.on("call:initiate", (data) => void handleClientCallInitiate("call:initiate", data));
  socket.on("call:ring", (data) => void handleClientCallInitiate("call:ring", data));

  // ═══════ Live Location Tracking Room Handlers (Authorized by Booking Ownership) ═══════
  socket.on("booking:subscribe", async (data) => {
    if (!data || !data.bookingId) return;
    const bookingId = data.bookingId;

    try {
      const bookingRes = await pool.query(
        "SELECT id, customer_id, provider_id FROM bookings WHERE id = $1 LIMIT 1",
        [bookingId]
      );

      if (bookingRes.rows.length === 0) {
        socket.emit("error", { message: "Booking not found" });
        return;
      }

      const booking = bookingRes.rows[0];
      const isOwner =
        booking.customer_id === userId ||
        booking.provider_id === userId;

      if (!isOwner) {
        console.warn(`[Location Auth] User ${userId} unauthorized to subscribe to booking ${bookingId}`);
        socket.emit("error", { message: "Unauthorized: You do not have access to this booking" });
        return;
      }

      const bookingRoom = `booking:${bookingId}`;
      socket.join(bookingRoom);
      console.log(`[Location Server] User ${userId} joined room ${bookingRoom}`);
    } catch (err) {
      console.error("[Location Auth] Error verifying booking subscription ownership:", err);
      socket.emit("error", { message: "Internal server error authorizing booking access" });
    }
  });

  socket.on("booking:unsubscribe", (data) => {
    if (data && data.bookingId) {
      const bookingRoom = `booking:${data.bookingId}`;
      socket.leave(bookingRoom);
      console.log(`[Location Server] User ${userId} left room ${bookingRoom}`);
    }
  });

  // Coordinate validation helper: -90 <= lat <= 90 and -180 <= lng <= 180
  function isValidCoordinate(lat, lng) {
    const numLat = Number(lat);
    const numLng = Number(lng);
    return (
      Number.isFinite(numLat) &&
      Number.isFinite(numLng) &&
      numLat >= -90 &&
      numLat <= 90 &&
      numLng >= -180 &&
      numLng <= 180
    );
  }

  // Provider Live GPS Location Handler
  socket.on("provider:location:update", async (data) => {
    if (!data || !data.bookingId) return;
    const rl = checkSocketRateLimit(`loc_prov:${userId}`, 120, 60_000);
    if (!rl.allowed) {
      return;
    }
    const bookingId = data.bookingId;

    if (!isValidCoordinate(data.latitude, data.longitude)) {
      console.warn(`[Location Auth] Invalid coordinates rejected for booking ${bookingId}: lat=${data.latitude}, lng=${data.longitude}`);
      socket.emit("error", { message: "Invalid latitude or longitude coordinates" });
      return;
    }

    try {
      const bookingRes = await pool.query(
        "SELECT id, customer_id, provider_id, status FROM bookings WHERE id = $1 LIMIT 1",
        [bookingId]
      );

      if (bookingRes.rows.length === 0) {
        socket.emit("error", { message: "Booking not found" });
        return;
      }

      const booking = bookingRes.rows[0];
      const isAuthorizedProvider = booking.provider_id === userId;

      if (!isAuthorizedProvider) {
        console.warn(`[Location Auth] User ${userId} unauthorized to broadcast provider location for booking ${bookingId}`);
        socket.emit("error", { message: "Unauthorized: Only the assigned provider can broadcast provider location updates" });
        return;
      }

      // Server-side enforcement of active tracking lifecycle statuses
      const ACTIVE_TRACKING_STATUSES = ["OnTheWay", "Arrived", "Started"];
      if (!ACTIVE_TRACKING_STATUSES.includes(booking.status)) {
        console.warn(`[Location Auth] Rejected location broadcast: booking ${bookingId} status is '${booking.status}'`);
        socket.emit("error", { message: `Location update rejected: booking status '${booking.status}' is not in active tracking window` });
        return;
      }

      // Authoritative server timestamp calculation
      const serverTimestamp = Date.now();
      const clientTs = Number(data.timestamp);
      const safeClientTs = Number.isFinite(clientTs) && clientTs > 0 ? clientTs : null;

      const bookingRoom = `booking:${bookingId}`;
      const payload = {
        bookingId: data.bookingId,
        latitude: Number(data.latitude),
        longitude: Number(data.longitude),
        accuracy: typeof data.accuracy === "number" && Number.isFinite(data.accuracy) ? Number(data.accuracy) : null,
        heading: typeof data.heading === "number" && Number.isFinite(data.heading) ? Number(data.heading) : null,
        speed: typeof data.speed === "number" && Number.isFinite(data.speed) ? Number(data.speed) : null,
        timestamp: serverTimestamp,
        clientTimestamp: safeClientTs
      };

      // Broadcast provider location update (single authoritative event to room)
      io.to(bookingRoom).emit("provider:location:update", payload);
    } catch (err) {
      console.error("[Location Auth] Error verifying provider location update ownership:", err);
      socket.emit("error", { message: "Internal server error authorizing location update" });
    }
  });

  // Customer Live GPS Location Handler
  socket.on("customer:location:update", async (data) => {
    if (!data || !data.bookingId) return;
    const rl = checkSocketRateLimit(`loc_cust:${userId}`, 120, 60_000);
    if (!rl.allowed) {
      return;
    }
    const bookingId = data.bookingId;

    if (!isValidCoordinate(data.latitude, data.longitude)) {
      console.warn(`[Location Auth] Invalid customer coordinates rejected for booking ${bookingId}: lat=${data.latitude}, lng=${data.longitude}`);
      socket.emit("error", { message: "Invalid latitude or longitude coordinates" });
      return;
    }

    try {
      const bookingRes = await pool.query(
        "SELECT id, customer_id, provider_id, status FROM bookings WHERE id = $1 LIMIT 1",
        [bookingId]
      );

      if (bookingRes.rows.length === 0) {
        socket.emit("error", { message: "Booking not found" });
        return;
      }

      const booking = bookingRes.rows[0];
      const isAuthorizedCustomer = booking.customer_id === userId;

      if (!isAuthorizedCustomer) {
        console.warn(`[Location Auth] User ${userId} unauthorized to broadcast customer location for booking ${bookingId}`);
        socket.emit("error", { message: "Unauthorized: Only the assigned customer can broadcast live customer location updates" });
        return;
      }

      // Server-side enforcement of active tracking lifecycle statuses
      const ACTIVE_TRACKING_STATUSES = ["OnTheWay", "Arrived", "Started"];
      if (!ACTIVE_TRACKING_STATUSES.includes(booking.status)) {
        console.warn(`[Location Auth] Rejected customer location broadcast: booking ${bookingId} status is '${booking.status}'`);
        socket.emit("error", { message: `Location update rejected: booking status '${booking.status}' is not in active tracking window` });
        return;
      }

      // Authoritative server timestamp calculation
      const serverTimestamp = Date.now();
      const clientTs = Number(data.timestamp);
      const safeClientTs = Number.isFinite(clientTs) && clientTs > 0 ? clientTs : null;

      const bookingRoom = `booking:${bookingId}`;
      const payload = {
        bookingId: data.bookingId,
        latitude: Number(data.latitude),
        longitude: Number(data.longitude),
        accuracy: typeof data.accuracy === "number" && Number.isFinite(data.accuracy) ? Number(data.accuracy) : null,
        heading: typeof data.heading === "number" && Number.isFinite(data.heading) ? Number(data.heading) : null,
        speed: typeof data.speed === "number" && Number.isFinite(data.speed) ? Number(data.speed) : null,
        timestamp: serverTimestamp,
        clientTimestamp: safeClientTs
      };

      // Broadcast customer location update to authorized room subscribers (provider)
      io.to(bookingRoom).emit("customer:location:update", payload);
    } catch (err) {
      console.error("[Location Auth] Error verifying customer location update ownership:", err);
      socket.emit("error", { message: "Internal server error authorizing customer location update" });
    }
  });

  socket.on("booking:status_update", async (data) => {
    if (!data || !data.bookingId || !data.status) return;
    const rl = checkSocketRateLimit(`booking_status:${userId}`, 30, 60_000);
    if (!rl.allowed) {
      socket.emit("error", { code: "RATE_LIMIT_EXCEEDED", message: "Too many status updates.", retryAfter: rl.retryAfter });
      return;
    }
    const bookingId = data.bookingId;
    const requestedStatus = data.status;

    try {
      const bookingRes = await pool.query(
        "SELECT id, customer_id, provider_id, status FROM bookings WHERE id = $1 LIMIT 1",
        [bookingId]
      );

      if (bookingRes.rows.length === 0) {
        socket.emit("error", { message: "Booking not found" });
        return;
      }

      const booking = bookingRes.rows[0];
      const isMember = booking.customer_id === userId || booking.provider_id === userId;

      if (!isMember) {
        console.warn(`[Status Auth] User ${userId} unauthorized to broadcast status for booking ${bookingId}`);
        socket.emit("error", { message: "Unauthorized status broadcast" });
        return;
      }

      const emitBookingStatusUpdate = (statusValue) => {
        const payload = {
          bookingId,
          status: statusValue,
          timestamp: Date.now()
        };
        const bookingRoom = `booking:${bookingId}`;
        io.to(bookingRoom).emit("booking:status_updated", payload);
        if (booking.customer_id) {
          io.to(`user:${booking.customer_id}`).emit("booking:status_updated", payload);
        }
        if (booking.provider_id) {
          io.to(`user:${booking.provider_id}`).emit("booking:status_updated", payload);
        }
      };

      // Verify that DB status matches requested status (ensuring REST API PATCH succeeded first)
      if (booking.status !== requestedStatus) {
        console.warn(`[Status Auth] Status mismatch for booking ${bookingId}: DB is '${booking.status}', claimed is '${requestedStatus}'`);
        // Broadcast the actual DB status so clients sync with source of truth
        emitBookingStatusUpdate(booking.status);
        return;
      }

      console.log(`[Status Broadcast] Verified DB status for booking ${bookingId}: ${booking.status}`);
      emitBookingStatusUpdate(booking.status);
    } catch (err) {
      console.error("[Status Auth] Error verifying booking status update:", err);
    }
  });

  async function verifyConversationParticipant(conversationId, actorUserId) {
    if (!conversationId || !actorUserId) {
      return { ok: false, error: "Invalid conversation or user" };
    }
    const convRes = await pool.query(
      "SELECT id, customer_id, provider_id FROM conversations WHERE id = $1 LIMIT 1",
      [conversationId]
    );
    if (convRes.rows.length === 0) {
      return { ok: false, error: "Conversation not found" };
    }
    const conv = convRes.rows[0];
    if (conv.customer_id !== actorUserId && conv.provider_id !== actorUserId) {
      return { ok: false, error: "Unauthorized: You are not a participant in this conversation" };
    }
    return { ok: true, conv };
  }

  // Real-Time Chat Handlers
  socket.on("chat:join_conversation", async (data) => {
    if (!data || !data.conversationId) return;
    const conversationId = data.conversationId;
    try {
      const check = await verifyConversationParticipant(conversationId, userId);
      if (!check.ok) {
        if (check.error.startsWith("Unauthorized")) {
          console.warn(`[Chat Auth] User ${userId} unauthorized to join conversation ${conversationId}`);
        }
        socket.emit("chat:error", { error: check.error });
        return;
      }
      const convRoom = `conversation:${conversationId}`;
      socket.join(convRoom);
      console.log(`[Chat Server] User ${userId} joined chat room ${convRoom}`);
    } catch (err) {
      console.error("[Chat Auth] Error verifying conversation ownership:", err);
      socket.emit("chat:error", { error: "Internal server error authorizing conversation access" });
    }
  });

  socket.on("chat:leave_conversation", (data) => {
    if (data && data.conversationId) {
      const convRoom = `conversation:${data.conversationId}`;
      socket.leave(convRoom);
      console.log(`[Chat Server] User ${userId} left chat room ${convRoom}`);
    }
  });

function formatMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderRole: row.sender_role,
    body: row.body || "",
    mediaUrl: row.media_url || null,
    locationUrl: row.location_url || null,
    latitude: row.latitude ? Number(row.latitude) : null,
    longitude: row.longitude ? Number(row.longitude) : null,
    messageType: row.message_type || "text",
    readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString()
  };
}

  socket.on("chat:send_message", async (data) => {
    if (!data || !data.conversationId) return;
    const rl = checkSocketRateLimit(`chat_msg:${userId}`, 60, 60_000);
    if (!rl.allowed) {
      console.warn(`[SECURITY_RATE_LIMIT] event=SOCKET_CHAT_SPAM userId=${userId} retryAfter=${rl.retryAfter}`);
      socket.emit("chat:error", { code: "RATE_LIMIT_EXCEEDED", error: "Too many messages. Please slow down.", retryAfter: rl.retryAfter });
      return;
    }
    try {
      const { conversationId, body, mediaUrl, locationUrl, latitude, longitude, messageType } = data;

      const check = await verifyConversationParticipant(conversationId, userId);
      if (!check.ok) {
        if (check.error.startsWith("Unauthorized")) {
          console.warn(`[Chat Auth] User ${userId} unauthorized to send message in conversation ${conversationId}`);
        }
        socket.emit("chat:error", { error: check.error });
        return;
      }
      const conv = check.conv;
      const messageId = `msg-${Date.now()}-${Math.floor(Math.random() * 8999 + 1000)}`;
      const senderRole = socket.userRole || (String(userId).startsWith("provider") ? "provider" : "customer");

      const insertQuery = `
        INSERT INTO messages (id, conversation_id, sender_id, sender_role, body, media_url, location_url, latitude, longitude, message_type)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING *
      `;
      const values = [messageId, conversationId, userId, senderRole, body || "", mediaUrl || null, locationUrl || null, latitude || null, longitude || null, messageType || "text"];
      const result = await pool.query(insertQuery, values);
      const savedMsg = formatMessage(result.rows[0]);

      await pool.query("UPDATE conversations SET updated_at = NOW() WHERE id = $1", [conversationId]);

      const convRoom = `conversation:${conversationId}`;
      io.to(convRoom).emit("chat:receive_message", savedMsg);

      const peerId = (conv.customer_id === userId) ? conv.provider_id : conv.customer_id;
      if (peerId) {
        io.to(`user:${peerId}`).emit("chat:new_message_notification", { conversationId, message: savedMsg });

        // Check if peer is connected in their user socket room
        const peerRoom = io.sockets.adapter.rooms.get(`user:${peerId}`);
        const isPeerConnected = peerRoom && peerRoom.size > 0;
        if (!isPeerConnected) {
          const internalSecret = process.env.INTERNAL_API_SECRET || SIGNALING_SECRET;
          const appUrl = process.env.APP_URL || "http://127.0.0.1:3000";
          fetch(`${appUrl}/api/push/send`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              secret: internalSecret,
              userId: peerId,
              title: "New Message 💬",
              body: savedMsg.body || (savedMsg.messageType === "location" ? "📍 Shared Location" : "📷 Photo Attachment"),
              data: {
                type: "chat:message",
                conversationId,
                url: `/?conversationId=${conversationId}`
              }
            })
          }).catch(() => {});
        }
      }
    } catch (err) {
      console.error("[Chat Server] Error sending message:", err);
      socket.emit("chat:error", { error: "Failed to process message" });
    }
  });

  socket.on("chat:typing_start", async (data) => {
    if (!data || !data.conversationId) return;
    try {
      const check = await verifyConversationParticipant(data.conversationId, userId);
      if (!check.ok) {
        socket.emit("chat:error", { error: check.error });
        return;
      }
      socket.to(`conversation:${data.conversationId}`).emit("chat:user_typing", { conversationId: data.conversationId, userId });
    } catch (err) {
      console.error("[Chat Server] Error in typing_start:", err);
    }
  });

  socket.on("chat:typing_stop", async (data) => {
    if (!data || !data.conversationId) return;
    try {
      const check = await verifyConversationParticipant(data.conversationId, userId);
      if (!check.ok) {
        socket.emit("chat:error", { error: check.error });
        return;
      }
      socket.to(`conversation:${data.conversationId}`).emit("chat:user_stop_typing", { conversationId: data.conversationId, userId });
    } catch (err) {
      console.error("[Chat Server] Error in typing_stop:", err);
    }
  });

  socket.on("chat:mark_read", async (data) => {
    if (!data || !data.conversationId) return;
    try {
      const check = await verifyConversationParticipant(data.conversationId, userId);
      if (!check.ok) {
        socket.emit("chat:error", { error: check.error });
        return;
      }
      await pool.query("UPDATE messages SET read_at = NOW() WHERE conversation_id = $1 AND sender_id != $2 AND read_at IS NULL", [data.conversationId, userId]);
      io.to(`conversation:${data.conversationId}`).emit("chat:messages_read", { conversationId: data.conversationId, readBy: userId });
    } catch (err) {
      console.error("[Chat Server] Error marking read:", err);
    }
  });

  socket.on("chat:delete_message", async (data) => {
    if (!data || !data.messageId || !data.conversationId) return;
    try {
      const check = await verifyConversationParticipant(data.conversationId, userId);
      if (!check.ok) {
        socket.emit("chat:error", { error: check.error });
        return;
      }
      const delRes = await pool.query(
        "UPDATE messages SET is_deleted_from_ui = TRUE WHERE id = $1 AND conversation_id = $2 AND sender_id = $3",
        [data.messageId, data.conversationId, userId]
      );
      if (!delRes.rowCount) {
        socket.emit("chat:error", { error: "Unauthorized: Only the sender can delete this message" });
        return;
      }
      io.to(`conversation:${data.conversationId}`).emit("chat:message_deleted", { messageId: data.messageId, conversationId: data.conversationId });
    } catch (err) {
      console.error("[Chat Server] Error deleting message:", err);
    }
  });

  socket.on("disconnect", (reason) => {
    console.log(`[Signaling Server] User disconnected: ${userId} (Reason: ${reason})`);
  });
});

function timingSafeSecretEqual(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function isInternalSecretAuthorized(candidate) {
  if (!candidate || typeof candidate !== "string") return false;
  const candidateNorm = normalizeSecret(candidate);
  if (!candidateNorm) return false;

  const allowed = [
    SIGNALING_SECRET,
    INTERNAL_API_SECRET,
    process.env.SIGNALING_INTERNAL_SECRET_FALLBACK ? normalizeSecret(process.env.SIGNALING_INTERNAL_SECRET_FALLBACK) : null
  ].filter(Boolean);

  let matched = false;
  for (const s of allowed) {
    if (timingSafeSecretEqual(candidateNorm, s)) {
      matched = true;
    }
  }
  return matched;
}

app.get("/internal/fingerprints", (req, res) => {
  const authHeader = req.headers.authorization || "";
  const secret = authHeader.replace("Bearer ", "").trim() || req.query.secret;
  if (!isInternalSecretAuthorized(secret)) {
    return res.status(403).json({ error: "Forbidden: Invalid internal secret" });
  }

  return res.json({
    service: "backend",
    timestamp: new Date().toISOString(),
    fingerprints: {
      JWT_SECRET: getSecretFingerprint(JWT_SECRET).slice(0, 8),
      SIGNALING_INTERNAL_SECRET: getSecretFingerprint(SIGNALING_SECRET).slice(0, 8),
      INTERNAL_API_SECRET: getSecretFingerprint(INTERNAL_API_SECRET).slice(0, 8)
    }
  });
});

app.post("/api/chat/broadcast", (req, res) => {
  const { secret, conversationId, event, payload } = req.body;
  if (!isInternalSecretAuthorized(secret)) {
    return res.status(403).json({ error: "Forbidden: Invalid internal secret" });
  }
  if (conversationId && event && payload) {
    const formattedPayload = (payload && payload.conversation_id) ? formatMessage(payload) : payload;
    io.to(`conversation:${conversationId}`).emit(event, formattedPayload);
  }
  return res.json({ success: true });
});

app.post("/api/location/broadcast", (req, res) => {
  const { secret, bookingId, event, payload } = req.body;
  if (!isInternalSecretAuthorized(secret)) {
    console.warn(`[Signaling Server] /api/location/broadcast rejected: secret mismatch (fingerprint: ${getSecretFingerprint(secret)})`);
    return res.status(403).json({ error: "Forbidden: Invalid internal secret" });
  }
  if (bookingId && event && payload) {
    io.to(`booking:${bookingId}`).emit(event, payload);
  }
  return res.json({ success: true });
});

// REST API for Next.js backend to push call signaling events
app.post("/api/signal", (req, res) => {
  const { secret, type, targetUserId, targetUserIds, call, livekit, timestamp, reason, endedByUserId, endedByRole, endedByName, endedAt } = req.body;

  if (!isInternalSecretAuthorized(secret)) {
    console.warn(`[Signaling Server] /api/signal rejected: secret mismatch (fingerprint: ${getSecretFingerprint(secret)})`);
    return res.status(403).json({ error: "Forbidden: Invalid internal secret" });
  }

  if (!type || !call) {
    return res.status(400).json({ error: "Bad Request: Missing type or call payload" });
  }

  const payload = {
    type,
    call,
    livekit,
    reason: reason || call.endReason || (call.status === "REJECTED" ? "declined" : call.status === "CANCELLED" ? "cancelled" : "ended"),
    endedByUserId: endedByUserId || call.endedByUserId || null,
    endedByRole: endedByRole || call.endedByRole || null,
    endedByName: endedByName || null,
    endedAt: endedAt || call.endedAt || new Date().toISOString(),
    timestamp: timestamp || Date.now()
  };

  const isTerminalSignal = type === "call:ended" || type === "call:reject" || type === "call:end" || type === "call:cancel" || type === "call:missed" || type === "call:busy";
  if (isTerminalSignal) {
    console.log(`[CALL-END] forwarding callId=${call.id} type=${type} reason=${payload.reason}`);
    if (call.callerId) {
  console.log(`[CALL-END] target caller room=user:${call.callerId}`);
}

if (call.receiverId) {
  console.log(`[CALL-END] target receiver room=user:${call.receiverId}`);
}
  }

  if (targetUserIds && Array.isArray(targetUserIds)) {
    targetUserIds.forEach((uid) => {
      if (uid) {
        io.to(`user:${uid}`).emit("call:signal", payload);
        io.to(`user:${uid}`).emit(type, payload);
      }
    });
  } else if (targetUserId) {
    io.to(`user:${targetUserId}`).emit("call:signal", payload);
    io.to(`user:${targetUserId}`).emit(type, payload);
  } else {
    // Fallback: emit to both caller and receiver
    if (call.callerId) {
      io.to(`user:${call.callerId}`).emit("call:signal", payload);
      io.to(`user:${call.callerId}`).emit(type, payload);
    }

    if (call.receiverId) {
      io.to(`user:${call.receiverId}`).emit("call:signal", payload);
      io.to(`user:${call.receiverId}`).emit(type, payload);
    }
  }

  return res.json({ success: true, delivered: true });
});

// ═══════ Authoritative Stale Call Expiry Background Worker (45-second timeout) ═══════
let isStaleCallCleanupRunning = false;
const runStaleCallCleanup = async () => {
  if (isStaleCallCleanupRunning) return;
  isStaleCallCleanupRunning = true;
  try {
    const res = await pool.query(
      `WITH stale AS (
         SELECT id
         FROM calls
         WHERE status IN ('INITIATED', 'RINGING')
           AND created_at <= NOW() - INTERVAL '45 seconds'
         ORDER BY created_at ASC
         LIMIT 50
         FOR UPDATE SKIP LOCKED
       )
       UPDATE calls c
       SET status = 'MISSED',
           end_reason = 'timeout',
           ended_at = NOW(),
           duration_seconds = 0
       FROM stale
       WHERE c.id = stale.id
       RETURNING
           c.id,
           c.caller_id,
           c.receiver_id,
           c.booking_id,
           c.created_at,
           c.ended_at;`
    );

    if (res.rows.length > 0) {
      for (const call of res.rows) {
        console.log(`[CALL_TIMEOUT] Server background worker expired stale call: callId=${call.id} callerId=${call.caller_id} receiverId=${call.receiver_id}`);
        console.log(`[CALL_TIMEOUT] callId=${call.id} dbStatus=MISSED action=expired`);
        const payload = {
          type: "call:ended",
          call: {
            id: call.id,
            callerId: call.caller_id,
            receiverId: call.receiver_id,
            bookingId: call.booking_id,
            status: "MISSED",
            endReason: "timeout",
            endedAt: call.ended_at || new Date().toISOString()
          },
          reason: "timeout",
          endedByRole: "system",
          endedByName: "System Timeout",
          endedAt: call.ended_at || new Date().toISOString(),
          timestamp: Date.now()
        };

        const targetRooms = [];

if (call.caller_id) {
  targetRooms.push(`user:${call.caller_id}`);
}

if (call.receiver_id) {
  targetRooms.push(`user:${call.receiver_id}`);
}

if (targetRooms.length > 0) {
  io.to(targetRooms).emit("call:ended", payload);
}

      }
    }
  } catch (err) {
    console.error("[CALL_TIMEOUT] Error in background stale call cleanup:", err.message);
  } finally {
    isStaleCallCleanupRunning = false;
  }
};

setInterval(runStaleCallCleanup, 15000);

app.get("/health", async (req, res) => {
  let dbStatus = "ok";
  try {
    const client = await Promise.race([
      pool.connect(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Database timeout (2000ms)")), 2000))
    ]);
    try {
      await client.query("SELECT 1");
    } finally {
      client.release();
    }
  } catch (err) {
    dbStatus = "error";
  }

  const statusCode = dbStatus === "ok" ? 200 : 503;
  res.status(statusCode).json({
    status: dbStatus === "ok" ? "ok" : "degraded",
    uptime: Math.floor(process.uptime()),
    db: dbStatus
  });
});

app.get("/ready", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.status(200).json({ ready: true, uptime: Math.floor(process.uptime()) });
  } catch (err) {
    res.status(503).json({ ready: false, error: "Database not ready" });
  }
});

let isShuttingDown = false;

const gracefulShutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[Signaling Server] Received ${signal}. Starting graceful shutdown...`);

  try {
    io.emit("server:shutdown", { message: "Signaling server is shutting down for maintenance" });
  } catch (_) {}

  server.close(async () => {
    console.log("[Signaling Server] HTTP server closed.");
    try {
      io.close();
      console.log("[Signaling Server] Socket.IO engine closed.");
    } catch (_) {}

    try {
      await pool.end();
      console.log("[Signaling Server] PostgreSQL connection pool closed.");
    } catch (err) {
      console.error("[Signaling Server] Error closing database pool:", err?.message || err);
    }

    console.log("[Signaling Server] Graceful shutdown complete. Exiting cleanly.");
    process.exit(0);
  });

  setTimeout(() => {
    console.error("[Signaling Server] Forcefully terminating after 10s timeout.");
    process.exit(1);
  }, 10000).unref();
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

process.on("uncaughtException", (err) => {
  console.error("[Signaling Server] FATAL UNCAUGHT EXCEPTION:", err);
  gracefulShutdown("uncaughtException");
});

process.on("unhandledRejection", (reason) => {
  console.error("[Signaling Server] UNHANDLED PROMISE REJECTION:", reason);
});

server.listen(PORT, "0.0.0.0", async () => {
  console.log(`=======================================================`);
  console.log(`BelConnect Signaling Server running on port ${PORT} (0.0.0.0)`);
  console.log(`[CORS] Allowed Origins: ${ALLOWED_ORIGIN}`);
  if (ALLOW_VERCEL_PREVIEWS) {
    console.log(`[CORS] Vercel preview deployments allowed: true`);
  }
  if (ALLOW_DEVTUNNELS) {
    console.log(`[CORS] Dev tunnels allowed: true`);
  }

  // Startup database connectivity verification (no secrets logged)
  try {
    await pool.query("SELECT 1");
    console.log(`[Database] PostgreSQL connection: ok`);
  } catch (dbErr) {
    console.error(`[Database] PostgreSQL connection: error (${dbErr.message})`);
  }

  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`=======================================================`);
});

server.on("error", (err) => {
  console.error("[Signaling Server] Server error:", err);
});
