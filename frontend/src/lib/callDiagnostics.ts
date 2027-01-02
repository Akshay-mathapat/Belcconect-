"use client";

import { ConnectionQuality, ConnectionState, LocalParticipant, RemoteParticipant, Track } from "livekit-client";

export type CallMediaHealthPhase =
  | "signaling_connected"
  | "connecting_room"
  | "waiting_for_participant"
  | "microphone_connecting"
  | "waiting_for_remote_audio"
  | "playback_blocked"
  | "connected_media_ready"
  | "intentionally_muted"
  | "weak_network"
  | "recovering_audio"
  | "media_failed";

export interface CallAudioSampleSnapshot {
  outboundAudioBytes: number;
  inboundAudioBytes: number;
  outboundAudioPackets: number;
  inboundAudioPackets: number;
}

export interface CallAudioHealthStats extends CallAudioSampleSnapshot {
  connectionState: ConnectionState;
  phase: CallMediaHealthPhase;
  localMicPublished: boolean;
  localMicMuted: boolean;
  localTrackReadyState: string | null;
  localTrackEnabled: boolean | null;
  remoteParticipantPresent: boolean;
  remoteParticipantIdentity: string | null;
  remoteAudioSubscribed: boolean;
  canPlayAudio: boolean;
  packetLossPct: number | null;
  jitterMs: number | null;
  rttMs: number | null;
  iceConnectionState: string | null;
  connectionQuality: ConnectionQuality | null;
  isMediaHealthy: boolean;
  outboundStalled: boolean;
  inboundStalled: boolean;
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
  isRecoveringAudio?: boolean;
  micPermissionError: string | null;
  prevSample?: CallAudioSampleSnapshot | null;
  consecutiveStallCount?: number;
}): Promise<CallAudioHealthStats> {
  const {
    connectionState,
    localParticipant,
    remoteParticipant,
    remoteAudioSubscribed,
    canPlayAudio,
    isUserMuted,
    isPeerReconnecting,
    isRecoveringAudio = false,
    micPermissionError,
    prevSample = null,
    consecutiveStallCount = 0,
  } = params;

  const micPub = localParticipant?.getTrackPublication(Track.Source.Microphone);
  const mediaStreamTrack = (micPub?.track as any)?.mediaStreamTrack as MediaStreamTrack | undefined;
  const localTrackReadyState = mediaStreamTrack?.readyState ?? null;
  const localTrackEnabled = typeof mediaStreamTrack?.enabled === "boolean" ? mediaStreamTrack.enabled : null;
  const localMicPublished = Boolean(micPub && micPub.track && localTrackReadyState !== "ended");
  const localMicMuted = Boolean(isUserMuted || micPub?.isMuted);
  const remoteParticipantPresent = Boolean(remoteParticipant);
  const remoteParticipantIdentity = remoteParticipant?.identity ?? null;

  let packetLossPct: number | null = null;
  let jitterMs: number | null = null;
  let rttMs: number | null = null;
  let iceConnectionState: string | null = null;
  let outboundAudioBytes = 0;
  let inboundAudioBytes = 0;
  let outboundAudioPackets = 0;
  let inboundAudioPackets = 0;

  try {
    const localReport = await micPub?.track?.getRTCStatsReport();
    if (localReport) {
      localReport.forEach((stat: any) => {
        if (stat.type === "outbound-rtp" && stat.kind === "audio") {
          outboundAudioBytes += Number(stat.bytesSent || 0);
          outboundAudioPackets += Number(stat.packetsSent || 0);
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
        if (stat.type === "transport" && stat.iceState) {
          iceConnectionState = String(stat.iceState);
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
          inboundAudioPackets += Number(stat.packetsReceived || 0);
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

  // Only flag outbound stall if unmuted, track ended or zero progress across consecutive samples
  const outboundDelta = prevSample ? outboundAudioBytes - prevSample.outboundAudioBytes : 0;
  const inboundDelta = prevSample ? inboundAudioBytes - prevSample.inboundAudioBytes : 0;
  const outboundStalled = Boolean(
    !localMicMuted &&
      localTrackReadyState === "ended" &&
      prevSample &&
      outboundDelta <= 0 &&
      consecutiveStallCount >= 2
  );
  const inboundStalled = Boolean(
    remoteParticipantPresent &&
      remoteAudioSubscribed &&
      iceConnectionState === "failed" &&
      prevSample &&
      inboundDelta <= 0 &&
      consecutiveStallCount >= 2
  );

  const roomConnected = connectionState === ConnectionState.Connected;
  const isMediaHealthy =
    roomConnected &&
    remoteParticipantPresent &&
    remoteAudioSubscribed &&
    canPlayAudio &&
    (localMicPublished || localMicMuted) &&
    !micPermissionError &&
    !outboundStalled &&
    !inboundStalled;

  let phase: CallMediaHealthPhase = "connecting_room";
  let statusMessage = "Connecting audio...";

  if (connectionState === ConnectionState.Reconnecting || isRecoveringAudio) {
    phase = "recovering_audio";
    statusMessage = "Recovering audio...";
  } else if (isPeerReconnecting) {
    phase = "recovering_audio";
    statusMessage = "Peer reconnecting...";
  } else if (micPermissionError) {
    phase = "media_failed";
    statusMessage = "Microphone permission needed";
  } else if (!roomConnected) {
    phase = connectionState === ConnectionState.Disconnected ? "media_failed" : "connecting_room";
    statusMessage = connectionState === ConnectionState.Disconnected ? "Media connection failed" : "Connecting audio...";
  } else if (!remoteParticipantPresent) {
    phase = "waiting_for_participant";
    statusMessage = "Waiting for other person...";
  } else if (outboundStalled || inboundStalled) {
    phase = "media_failed";
    statusMessage = "Audio interrupted — tap Retry Audio";
  } else if (!localMicPublished && !localMicMuted) {
    phase = "microphone_connecting";
    statusMessage = "Connecting microphone...";
  } else if (!canPlayAudio) {
    phase = "playback_blocked";
    statusMessage = "Tap to enable call audio";
  } else if (!remoteAudioSubscribed) {
    phase = "waiting_for_remote_audio";
    statusMessage = "Waiting for remote audio...";
  } else if (isWeakNetwork) {
    phase = "weak_network";
    statusMessage = "Weak connection — recovering audio";
  } else if (localMicMuted) {
    phase = "intentionally_muted";
    statusMessage = "Connected (Muted)";
  } else {
    phase = "connected_media_ready";
    statusMessage = "Connected";
  }

  return {
    connectionState,
    phase,
    localMicPublished,
    localMicMuted,
    localTrackReadyState,
    localTrackEnabled,
    remoteParticipantPresent,
    remoteParticipantIdentity,
    remoteAudioSubscribed,
    canPlayAudio,
    packetLossPct,
    jitterMs,
    rttMs,
    outboundAudioBytes,
    inboundAudioBytes,
    outboundAudioPackets,
    inboundAudioPackets,
    iceConnectionState,
    connectionQuality,
    isMediaHealthy,
    outboundStalled,
    inboundStalled,
    statusMessage,
  };
}
