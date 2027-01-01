"use client";

import { ConnectionQuality, ConnectionState, LocalParticipant, RemoteParticipant, Track } from "livekit-client";

export interface CallAudioHealthStats {
  connectionState: ConnectionState;
  localMicPublished: boolean;
  localMicMuted: boolean;
  remoteParticipantPresent: boolean;
  remoteAudioSubscribed: boolean;
  canPlayAudio: boolean;
  packetLossPct: number | null;
  jitterMs: number | null;
  rttMs: number | null;
  outboundAudioBytes: number;
  inboundAudioBytes: number;
  connectionQuality: ConnectionQuality | null;
  isMediaHealthy: boolean;
  statusMessage: string;
}

export async function collectCallAudioStats(params: {
  connectionState: ConnectionState;
  localParticipant?: LocalParticipant;
  remoteParticipant?: RemoteParticipant;
  remoteAudioSubscribed: boolean;
  canPlayAudio: boolean;
  isUserMuted: boolean;
  isPeerReconnecting: boolean;
  micPermissionError: string | null;
}): Promise<CallAudioHealthStats> {
  const {
    connectionState,
    localParticipant,
    remoteParticipant,
    remoteAudioSubscribed,
    canPlayAudio,
    isUserMuted,
    isPeerReconnecting,
    micPermissionError,
  } = params;

  const micPub = localParticipant?.getTrackPublication(Track.Source.Microphone);
  const localMicPublished = Boolean(micPub && micPub.track);
  const localMicMuted = Boolean(isUserMuted || micPub?.isMuted);
  const remoteParticipantPresent = Boolean(remoteParticipant);

  let packetLossPct: number | null = null;
  let jitterMs: number | null = null;
  let rttMs: number | null = null;
  let outboundAudioBytes = 0;
  let inboundAudioBytes = 0;

  try {
    const localReport = await micPub?.track?.getRTCStatsReport();
    if (localReport) {
      localReport.forEach((stat: any) => {
        if (stat.type === "outbound-rtp" && stat.kind === "audio") {
          outboundAudioBytes += Number(stat.bytesSent || 0);
        }
        if (stat.type === "remote-inbound-rtp" && stat.kind === "audio") {
          if (typeof stat.roundTripTime === "number") {
            rttMs = Math.round(stat.roundTripTime * 1000);
          }
          if (typeof stat.fractionLost === "number") {
            packetLossPct = Math.round(stat.fractionLost * 1000) / 10;
          }
          if (typeof stat.jitter === "number") {
            jitterMs = Math.round(stat.jitter * 1000);
          }
        }
        if (stat.type === "candidate-pair" && stat.state === "succeeded" && stat.nominated) {
          if (rttMs === null && typeof stat.currentRoundTripTime === "number") {
            rttMs = Math.round(stat.currentRoundTripTime * 1000);
          }
        }
      });
    }
  } catch {
    // Ignore transient stats read failures
  }

  try {
    const remoteAudioPub = remoteParticipant
      ? Array.from(remoteParticipant.audioTrackPublications.values())[0]
      : undefined;
    const remoteReport = await remoteAudioPub?.track?.getRTCStatsReport();
    if (remoteReport) {
      remoteReport.forEach((stat: any) => {
        if (stat.type === "inbound-rtp" && stat.kind === "audio") {
          inboundAudioBytes += Number(stat.bytesReceived || 0);
          if (typeof stat.jitter === "number") {
            jitterMs = Math.round(stat.jitter * 1000);
          }
          const lost = Number(stat.packetsLost || 0);
          const recv = Number(stat.packetsReceived || 0);
          if (lost + recv > 0 && packetLossPct === null) {
            packetLossPct = Math.round((lost / (lost + recv)) * 1000) / 10;
          }
        }
      });
    }
  } catch {
    // Ignore transient stats read failures
  }

  const connectionQuality = remoteParticipant?.connectionQuality ?? localParticipant?.connectionQuality ?? null;
  const isWeakNetwork =
    connectionQuality === ConnectionQuality.Poor ||
    connectionQuality === ConnectionQuality.Lost ||
    (packetLossPct !== null && packetLossPct > 3) ||
    (rttMs !== null && rttMs > 300);

  const roomConnected = connectionState === ConnectionState.Connected;
  const isMediaHealthy =
    roomConnected &&
    remoteParticipantPresent &&
    remoteAudioSubscribed &&
    canPlayAudio &&
    (localMicPublished || isUserMuted) &&
    !micPermissionError;

  let statusMessage = "Connecting audio...";
  if (connectionState === ConnectionState.Reconnecting) {
    statusMessage = "Reconnecting...";
  } else if (isPeerReconnecting) {
    statusMessage = "Peer reconnecting...";
  } else if (micPermissionError) {
    statusMessage = "Microphone permission needed";
  } else if (!roomConnected) {
    statusMessage = "Connecting audio...";
  } else if (!remoteParticipantPresent) {
    statusMessage = "Waiting for other person...";
  } else if (!canPlayAudio) {
    statusMessage = "Tap to enable call audio";
  } else if (!remoteAudioSubscribed) {
    statusMessage = "Waiting for remote audio...";
  } else if (isWeakNetwork) {
    statusMessage = "Weak connection — recovering audio";
  } else if (isUserMuted) {
    statusMessage = "Connected (Muted)";
  } else {
    statusMessage = "Connected";
  }

  return {
    connectionState,
    localMicPublished,
    localMicMuted,
    remoteParticipantPresent,
    remoteAudioSubscribed,
    canPlayAudio,
    packetLossPct,
    jitterMs,
    rttMs,
    outboundAudioBytes,
    inboundAudioBytes,
    connectionQuality,
    isMediaHealthy,
    statusMessage,
  };
}
