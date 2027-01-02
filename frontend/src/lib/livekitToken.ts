import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export interface LiveKitSessionDetails {
  serverUrl: string;
  participantToken: string;
  roomName: string;
  identity: string;
}

export function generateLiveKitRoomName(callId: string): string {
  const sanitized = (callId || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
  return `cityconnect-call-${sanitized}`;
}

export function isPlaceholderSecret(secret?: string): boolean {
  if (!secret) return true;
  return secret.includes("•") || secret.includes("\u2022") || secret.startsWith("YOUR_") || secret.includes("bullet");
}

function getLiveKitConfig(): { apiKey: string; apiSecret: string; serverUrl: string } {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.LIVEKIT_URL;

  if (!serverUrl || serverUrl.includes("YOUR_PROJECT") || serverUrl.includes("localhost")) {
    throw new Error("[LIVEKIT_CONFIG_ERROR] LIVEKIT_URL is missing or contains placeholder values in environment variables.");
  }

  if (!apiKey || !apiSecret) {
    throw new Error("[LIVEKIT_CONFIG_ERROR] LIVEKIT_API_KEY or LIVEKIT_API_SECRET is not set in environment variables.");
  }

  if (isPlaceholderSecret(apiSecret)) {
    throw new Error("[LIVEKIT_CONFIG_ERROR] LIVEKIT_API_SECRET contains placeholder bullet characters.");
  }

  return { apiKey, apiSecret, serverUrl };
}

export async function generateLiveKitToken(
  callId: string,
  userId: string,
  userName?: string
): Promise<LiveKitSessionDetails> {
  const { apiKey, apiSecret, serverUrl } = getLiveKitConfig();

  const roomName = generateLiveKitRoomName(callId);
  const identity = userId;

  const at = new AccessToken(apiKey, apiSecret, {
    identity,
    name: userName || identity,
    ttl: "1h"
  });

  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canPublishData: true,
    canSubscribe: true,
  });

  const participantToken = await at.toJwt();

  return {
    serverUrl,
    participantToken,
    roomName,
    identity
  };
}

/**
 * Best-effort LiveKit room cleanup after call termination so stale rooms/participants
 * cannot linger. Never throws so call-end responses remain fast.
 */
export async function deleteLiveKitRoom(callId: string): Promise<void> {
  if (!callId) return;
  try {
    const { apiKey, apiSecret, serverUrl } = getLiveKitConfig();
    const httpUrl = serverUrl.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
    const client = new RoomServiceClient(httpUrl, apiKey, apiSecret);
    await client.deleteRoom(generateLiveKitRoomName(callId));
  } catch {
    // Room may already be closed or never created; ignore cleanup errors.
  }
}

/**
 * Checks LiveKit room participant count for stale-call reconciliation.
 * Returns true ONLY if LiveKit affirmatively confirms 0 participants or room not found;
 * returns null if LiveKit is unconfigured or unreachable so healthy calls are never killed.
 */
export async function isLiveKitRoomEmpty(callId: string, timeoutMs = 1500): Promise<boolean | null> {
  if (!callId) return null;
  try {
    const { apiKey, apiSecret, serverUrl } = getLiveKitConfig();
    const httpUrl = serverUrl.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
    const client = new RoomServiceClient(httpUrl, apiKey, apiSecret);
    const roomName = generateLiveKitRoomName(callId);
    const participants = await Promise.race([
      client.listParticipants(roomName),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("LiveKit listParticipants timeout")), timeoutMs))
    ]);
    return Array.isArray(participants) ? participants.length === 0 : null;
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    const status = err?.status || err?.code;
    if (status === 404 || msg.includes("not found") || msg.includes("does not exist")) {
      return true;
    }
    return null;
  }
}
