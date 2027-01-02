"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useConnectionState,
  useLocalParticipant,
  useRemoteParticipants,
  useAudioPlayback,
  useRoomContext,
} from "@livekit/components-react";
import {
  ConnectionState,
  ConnectionQuality,
  DisconnectReason,
  RoomEvent,
  RemoteTrack,
  RemoteTrackPublication,
  Track,
  type RoomOptions,
} from "livekit-client";
import { motion } from "framer-motion";
import { ShieldCheck, Volume2, Mic, RefreshCw, AlertCircle, PhoneOff, Loader2, ArrowRightLeft } from "lucide-react";
import { CallRecord } from "@/lib/calls";
import CallTimer from "./CallTimer";
import CallControls from "./CallControls";
import { callAudioManager } from "@/lib/callAudioManager";
import {
  collectCallAudioStats,
  type CallAudioHealthStats,
  type CallAudioSampleSnapshot,
} from "@/lib/callDiagnostics";
import {
  forceTakeOverCallMediaOwnership,
  isCallMediaOwnedByAnotherTab,
  releaseCallMediaOwnership,
  renewCallMediaOwnership,
  subscribeToCallMediaOwnership,
  tryAcquireCallMediaOwnership,
} from "@/lib/callMediaOwnership";
import { App } from "@capacitor/app";
import { nativeCallBridge } from "@/lib/nativeCallBridge";
import "@livekit/components-styles";

const PEER_RECOVERY_GRACE_MS = 25_000;
const INITIAL_JOIN_TIMEOUT_MS = 18_000;
const MAX_ROOM_RECOVERY_ATTEMPTS = 3;

const LIVEKIT_ROOM_OPTIONS: RoomOptions = {
  audioCaptureDefaults: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
  },
  publishDefaults: {
    dtx: true,
    red: true,
  },
  adaptiveStream: false,
  dynacast: true,
};

export interface LiveKitCredentials {
  serverUrl: string;
  participantToken: string;
  roomName: string;
  identity?: string;
}

interface LiveKitVoiceCallProps {
  call: CallRecord;
  livekit: LiveKitCredentials | null;
  currentUserId: string;
  onEndCall: () => void;
  onRequestFreshToken?: () => Promise<LiveKitCredentials | null>;
  prewarmOnly?: boolean;
}

function ConnectingCallOverlay({
  call,
  currentUserId,
  onEndCall,
  statusLabel = "Connecting audio...",
}: {
  call: CallRecord;
  currentUserId: string;
  onEndCall: () => void;
  statusLabel?: string;
}) {
  const isDemo = process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEMO_MODE === "true";
  const isCaller = currentUserId === call.callerId || (isDemo && currentUserId.includes("cust"));

  const peerName = isCaller ? (call.receiverName || "Service Partner") : (call.callerName || "Customer");
  const peerInitial = peerName.charAt(0).toUpperCase();

  return (
    <div className="fixed inset-0 z-[999999] bg-slate-950/85 backdrop-blur-xl flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 0 }}
        className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-800 p-8 shadow-2xl flex flex-col items-center text-center relative overflow-hidden"
      >
        <div className="absolute -top-24 -right-24 w-56 h-56 rounded-full blur-3xl bg-blue-500/15" />

        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700/80 text-[10px] font-bold text-slate-300 mb-6">
          <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          Encrypted Voice Line
        </div>

        <div className="relative mb-5">
          <div className="w-24 h-24 rounded-full border-4 border-slate-800 shadow-2xl relative z-10 flex items-center justify-center bg-slate-800 text-slate-200 text-4xl font-extrabold uppercase">
            {peerInitial}
          </div>
          <div className="absolute -bottom-1 -right-1 z-20 p-1.5 rounded-full ring-4 ring-slate-900 bg-slate-700 text-slate-300">
            <Volume2 className="w-3.5 h-3.5" />
          </div>
        </div>

        <h3 className="text-xl font-extrabold text-white tracking-tight">{peerName}</h3>
        <p className="text-xs text-slate-400 mt-1 font-medium">
          {call.serviceName || "BelConnect Voice Call"}
        </p>

        <div className="mt-4 mb-6 flex flex-col items-center gap-2">
          <span className="text-xs font-bold text-amber-400 tracking-wider uppercase animate-pulse flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            {statusLabel}
          </span>
        </div>

        <CallControls
          isMuted={false}
          onToggleMute={() => {}}
          onEndCall={onEndCall}
          callId={call.id}
        />
      </motion.div>
    </div>
  );
}

function suppressMediaSession() {
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      const actionHandlers: MediaSessionAction[] = [
        "play",
        "pause",
        "stop",
        "seekto",
        "previoustrack",
        "nexttrack",
      ];
      for (const action of actionHandlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {}
      }
    } catch (e) {
      console.warn("[MediaSession] Error neutralizing media session:", e);
    }
  }
}

function setCallMediaSessionActive(peerName: string, onEndCall: () => void) {
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = "playing";
      if (typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `BelConnect Call: ${peerName}`,
          artist: "BelConnect",
          album: "Active Voice Call"
        });
      }
      try {
        navigator.mediaSession.setActionHandler("hangup" as any, () => onEndCall());
      } catch {}
      try {
        navigator.mediaSession.setActionHandler("stop", () => onEndCall());
      } catch {}
    } catch (e) {
      console.warn("[MediaSession] Error setting active media session:", e);
    }
  }
}

function LiveKitVoiceContent({
  call,
  currentUserId,
  onEndCall,
  isUserMuted,
  userMutedRef,
  onSetUserMuted,
  isSpeakerOn,
  onSetSpeakerOn,
  isRecoveringSession,
  onResetRecoveryCount,
  mediaConnectedAtMs,
  onLatchMediaConnectedAt,
  onRetryAudio,
}: {
  call: CallRecord;
  currentUserId: string;
  onEndCall: () => void;
  isUserMuted: boolean;
  userMutedRef: React.MutableRefObject<boolean>;
  onSetUserMuted: (muted: boolean) => void;
  isSpeakerOn: boolean;
  onSetSpeakerOn: (enabled: boolean) => void;
  isRecoveringSession: boolean;
  onResetRecoveryCount: () => void;
  mediaConnectedAtMs: number | null;
  onLatchMediaConnectedAt: () => void;
  onRetryAudio: () => void;
}) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const remoteParticipants = useRemoteParticipants();
  const { canPlayAudio, startAudio } = useAudioPlayback();

  const [micPermissionError, setMicPermissionError] = useState<string | null>(null);
  const [remoteAudioSubscribed, setRemoteAudioSubscribed] = useState(false);
  const [waitingTimeout, setWaitingTimeout] = useState(false);
  const [peerReconnecting, setPeerReconnecting] = useState(false);
  const [audioHealth, setAudioHealth] = useState<CallAudioHealthStats | null>(null);

  const connectTimestampRef = useRef<number>(Date.now());
  const micRecoveryInFlightRef = useRef<boolean>(false);
  const peerGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevSampleRef = useRef<CallAudioSampleSnapshot | null>(null);
  const stallCountRef = useRef<number>(0);

  const isDemo = process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEMO_MODE === "true";
  const isCaller = currentUserId === call.callerId || (isDemo && currentUserId.includes("cust"));

  const peerName = isCaller ? (call.receiverName || "Service Partner") : (call.callerName || "Customer");
  const peerInitial = peerName.charAt(0).toUpperCase();

  const peer = remoteParticipants[0];
  const isPeerSpeaking = peer ? peer.isSpeaking : false;
  const isUserSpeaking = localParticipant ? localParticipant.isSpeaking : false;

  const micPublication = localParticipant?.getTrackPublication(Track.Source.Microphone);
  const micMediaTrack = (micPublication?.track as any)?.mediaStreamTrack as MediaStreamTrack | undefined;
  const localMicPublished = Boolean(
    micPublication &&
    micPublication.track &&
    micMediaTrack?.readyState !== "ended"
  );

  const roomConnected = connectionState === ConnectionState.Connected;
  const remoteParticipantPresent = remoteParticipants.length > 0;
  const isAudioReady =
    roomConnected &&
    remoteParticipantPresent &&
    remoteAudioSubscribed &&
    canPlayAudio === true &&
    (localMicPublished || isUserMuted) &&
    !micPermissionError;

  useEffect(() => {
    if (isAudioReady) {
      onLatchMediaConnectedAt();
      onResetRecoveryCount();
    }
  }, [isAudioReady, onLatchMediaConnectedAt, onResetRecoveryCount]);

  useEffect(() => {
    if (isAudioReady) {
      setCallMediaSessionActive(peerName, onEndCall);
    } else {
      suppressMediaSession();
    }
    return () => {
      suppressMediaSession();
    };
  }, [isAudioReady, peerName, onEndCall]);

  useEffect(() => {
    if (connectionState === ConnectionState.Connected || connectionState === ConnectionState.Disconnected) {
      suppressMediaSession();
    }
  }, [connectionState]);

  useEffect(() => {
    if (!room) return;
    suppressMediaSession();

    let initialSubscribed = false;
    room.remoteParticipants.forEach((participant) => {
      participant.audioTrackPublications?.forEach((pub) => {
        if (pub.isSubscribed || pub.track) {
          initialSubscribed = true;
        }
      });
    });
    setRemoteAudioSubscribed(initialSubscribed);

    const handleTrackSubscribed = (
      track: RemoteTrack,
      publication: RemoteTrackPublication
    ) => {
      if (track.kind === "audio") {
        console.log(`[LIVEKIT] remote-audio-subscribed trackSid=${track.sid} isSubscribed=${publication.isSubscribed}`);
        suppressMediaSession();
        setRemoteAudioSubscribed(true);
        setPeerReconnecting(false);
        if (peerGraceTimerRef.current) {
          clearTimeout(peerGraceTimerRef.current);
          peerGraceTimerRef.current = null;
        }
        console.log(`[CALL_PERF] accept_to_remote_audio_ms=${Date.now() - connectTimestampRef.current}`);
      }
    };

    const handleTrackUnsubscribed = (track: RemoteTrack) => {
      if (track.kind === "audio") {
        setRemoteAudioSubscribed(false);
      }
    };

    const handleTrackUnpublished = (publication: RemoteTrackPublication) => {
      if (publication.kind === "audio") {
        setRemoteAudioSubscribed(false);
      }
    };

    const handleParticipantDisconnected = (participant: any) => {
      console.warn(`[LIVEKIT] participant-disconnected identity=${participant.identity}; starting ${PEER_RECOVERY_GRACE_MS}ms recovery grace window`);
      setRemoteAudioSubscribed(false);
      setPeerReconnecting(true);
      if (peerGraceTimerRef.current) clearTimeout(peerGraceTimerRef.current);
      peerGraceTimerRef.current = setTimeout(() => {
        if (room.remoteParticipants.size === 0) {
          console.log("[LIVEKIT] Peer did not rejoin within recovery grace period. Ending call.");
          callAudioManager.playCallEndedSound();
          onEndCall();
        }
      }, PEER_RECOVERY_GRACE_MS);
    };

    const handleParticipantConnected = (participant: any) => {
      console.log(`[LIVEKIT] participant-connected identity=${participant.identity}`);
      setPeerReconnecting(false);
      if (peerGraceTimerRef.current) {
        clearTimeout(peerGraceTimerRef.current);
        peerGraceTimerRef.current = null;
      }
      participant.audioTrackPublications?.forEach((pub: any) => {
        if (pub.isSubscribed || pub.track) {
          setRemoteAudioSubscribed(true);
        }
      });
    };

    room.on(RoomEvent.TrackSubscribed, handleTrackSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, handleTrackUnsubscribed);
    room.on(RoomEvent.TrackUnpublished, handleTrackUnpublished);
    room.on(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected);
    room.on(RoomEvent.ParticipantConnected, handleParticipantConnected);

    return () => {
      if (peerGraceTimerRef.current) {
        clearTimeout(peerGraceTimerRef.current);
        peerGraceTimerRef.current = null;
      }
      suppressMediaSession();
      room.off(RoomEvent.TrackSubscribed, handleTrackSubscribed);
      room.off(RoomEvent.TrackUnsubscribed, handleTrackUnsubscribed);
      room.off(RoomEvent.TrackUnpublished, handleTrackUnpublished);
      room.off(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected);
      room.off(RoomEvent.ParticipantConnected, handleParticipantConnected);
    };
  }, [room, onEndCall]);

  const hadRemoteParticipantRef = useRef(false);
  useEffect(() => {
    if (remoteParticipants.length > 0) {
      hadRemoteParticipantRef.current = true;
      setPeerReconnecting(false);
      if (peerGraceTimerRef.current) {
        clearTimeout(peerGraceTimerRef.current);
        peerGraceTimerRef.current = null;
      }
    }
  }, [remoteParticipants.length]);

  useEffect(() => {
    if (roomConnected && !remoteParticipantPresent && !hadRemoteParticipantRef.current) {
      const timer = setTimeout(() => {
        setWaitingTimeout(true);
        console.log("[LIVEKIT] Call timeout: peer did not join within initial window. Ending call.");
        callAudioManager.playCallEndedSound();
        onEndCall();
      }, INITIAL_JOIN_TIMEOUT_MS);
      return () => clearTimeout(timer);
    }
    setWaitingTimeout(false);
  }, [roomConnected, remoteParticipantPresent, onEndCall]);

  // Single-flight microphone publication that strictly respects intentional user mute
  useEffect(() => {
    if (connectionState === ConnectionState.Connected && localParticipant) {
      let isMounted = true;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;
      let permInterval: ReturnType<typeof setInterval> | null = null;
      let retryCount = 0;
      let permCheckCount = 0;

      const syncMicState = async () => {
        if (!isMounted || micRecoveryInFlightRef.current) return;
        micRecoveryInFlightRef.current = true;
        try {
          if (userMutedRef.current) {
            if (localParticipant.isMicrophoneEnabled) {
              await localParticipant.setMicrophoneEnabled(false);
            }
            if (isMounted) setMicPermissionError(null);
            return;
          }

          if (!localParticipant.isMicrophoneEnabled) {
            await localParticipant.setMicrophoneEnabled(true);
          }
          if (isMounted) {
            setMicPermissionError(null);
            if (permInterval) {
              clearInterval(permInterval);
              permInterval = null;
            }
          }
        } catch (err: any) {
          const errMsg = err?.message || "";
          if (
            (errMsg.includes("engine not connected") ||
              errMsg.includes("timeout") ||
              err?.name === "PublishTrackError") &&
            retryCount < 8 &&
            isMounted
          ) {
            retryCount += 1;
            retryTimer = setTimeout(() => {
              micRecoveryInFlightRef.current = false;
              void syncMicState();
            }, 800);
            return;
          }

          if (isMounted) {
            if (err?.name === "NotAllowedError" || errMsg.includes("Permission")) {
              setMicPermissionError("Microphone permission required. Please allow access in the system dialog.");
              if (!permInterval) {
                permInterval = setInterval(() => {
                  permCheckCount += 1;
                  if (permCheckCount > 15) {
                    if (permInterval) clearInterval(permInterval);
                    permInterval = null;
                    return;
                  }
                  void syncMicState();
                }, 1000);
              }
            } else if (err?.name === "NotFoundError") {
              setMicPermissionError("No microphone hardware found on this device.");
            } else if (err?.name === "NotReadableError") {
              setMicPermissionError("Microphone is currently in use by another application.");
            } else {
              setMicPermissionError("Microphone connecting... Tap retry if audio does not start.");
            }
          }
        } finally {
          micRecoveryInFlightRef.current = false;
        }
      };

      void syncMicState();

      const permListener = nativeCallBridge.addPermissionListener((perm) => {
        if (perm === "microphone" && isMounted) {
          void syncMicState();
        }
      });

      const onFocus = () => {
        if (isMounted) {
          void syncMicState();
        }
      };
      window.addEventListener("focus", onFocus);

      let appResumeListener: any = null;
      if (typeof window !== "undefined" && nativeCallBridge.isNative()) {
        App.addListener("resume", () => {
          if (isMounted) {
            void syncMicState();
          }
        }).then((l) => { appResumeListener = l; }).catch(() => {});
      }

      startAudio().catch((err) => {
        console.warn("[LIVEKIT] Audio playback unlock warning:", err);
      });

      return () => {
        isMounted = false;
        if (retryTimer) clearTimeout(retryTimer);
        if (permInterval) clearInterval(permInterval);
        permListener.remove();
        window.removeEventListener("focus", onFocus);
        if (appResumeListener && appResumeListener.remove) appResumeListener.remove();
      };
    }
  }, [connectionState, localParticipant, startAudio, userMutedRef]);

  // 3s two-way audio health & consecutive-sample stall monitor
  useEffect(() => {
    if (!roomConnected) return;
    let cancelled = false;

    const runCheck = async () => {
      const stats = await collectCallAudioStats({
        connectionState,
        localParticipant,
        remoteParticipant: peer,
        remoteAudioSubscribed,
        canPlayAudio: canPlayAudio !== false,
        isUserMuted,
        isPeerReconnecting: peerReconnecting,
        isRecoveringAudio: isRecoveringSession,
        micPermissionError,
        prevSample: prevSampleRef.current,
        consecutiveStallCount: stallCountRef.current,
      });
      if (cancelled) return;

      const prev = prevSampleRef.current;
      const stalledNow = Boolean(
        prev &&
          stats.outboundAudioBytes === prev.outboundAudioBytes &&
          stats.localTrackReadyState === "ended" &&
          !isUserMuted
      );
      stallCountRef.current = stalledNow ? stallCountRef.current + 1 : 0;
      prevSampleRef.current = {
        outboundAudioBytes: stats.outboundAudioBytes,
        inboundAudioBytes: stats.inboundAudioBytes,
        outboundAudioPackets: stats.outboundAudioPackets,
        inboundAudioPackets: stats.inboundAudioPackets,
      };
      setAudioHealth(stats);
    };

    void runCheck();
    const interval = setInterval(() => void runCheck(), 3000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    roomConnected,
    connectionState,
    localParticipant,
    peer,
    remoteAudioSubscribed,
    canPlayAudio,
    isUserMuted,
    peerReconnecting,
    isRecoveringSession,
    micPermissionError,
  ]);

  const handleRetryMic = useCallback(async () => {
    if (!localParticipant || micRecoveryInFlightRef.current) return;
    micRecoveryInFlightRef.current = true;
    setMicPermissionError(null);
    // Respect intentional mute: only enable mic if user has not explicitly muted
    try {
      if (!userMutedRef.current) {
        await localParticipant.setMicrophoneEnabled(true);
      }
    } catch (err: any) {
      setMicPermissionError(err?.message || "Microphone permission error.");
    } finally {
      micRecoveryInFlightRef.current = false;
    }
  }, [localParticipant, userMutedRef]);

  const handleToggleMute = useCallback(async () => {
    if (!localParticipant || micRecoveryInFlightRef.current) return;
    micRecoveryInFlightRef.current = true;
    const nextMuted = !userMutedRef.current;
    userMutedRef.current = nextMuted;
    onSetUserMuted(nextMuted);
    try {
      await localParticipant.setMicrophoneEnabled(!nextMuted);
    } catch (err) {
      console.warn("[LIVEKIT] Toggle mute error:", err);
    } finally {
      micRecoveryInFlightRef.current = false;
    }
  }, [localParticipant, userMutedRef, onSetUserMuted]);

  useEffect(() => {
    if (roomConnected && nativeCallBridge.isNative()) {
      nativeCallBridge.setSpeakerphone(isSpeakerOn).catch(() => {});
    }
  }, [roomConnected, isSpeakerOn]);

  const handleToggleSpeaker = useCallback(async () => {
    if (!nativeCallBridge.isNative()) return;
    const next = !isSpeakerOn;
    const ok = await nativeCallBridge.setSpeakerphone(next);
    if (ok) {
      onSetSpeakerOn(next);
    }
  }, [isSpeakerOn, onSetSpeakerOn]);

  let statusBadgeText = audioHealth?.statusMessage || "Connecting audio...";
  let statusBadgeColor = "bg-amber-400 animate-ping";

  if (isRecoveringSession || connectionState === ConnectionState.Reconnecting || peerReconnecting) {
    statusBadgeText = peerReconnecting ? "Peer reconnecting..." : "Reconnecting...";
    statusBadgeColor = "bg-amber-400 animate-pulse";
  } else if (roomConnected) {
    if (!remoteParticipantPresent) {
      statusBadgeText = waitingTimeout ? "Other participant hasn't joined yet." : "Waiting for other person...";
      statusBadgeColor = "bg-amber-400 animate-pulse";
    } else if (canPlayAudio === false) {
      statusBadgeText = "Tap to enable call audio 🔊";
      statusBadgeColor = "bg-amber-500 animate-pulse";
    } else if (!remoteAudioSubscribed) {
      statusBadgeText = "Waiting for remote audio...";
      statusBadgeColor = "bg-amber-400 animate-pulse";
    } else if (audioHealth?.phase === "media_failed") {
      statusBadgeText = audioHealth.statusMessage;
      statusBadgeColor = "bg-rose-500 animate-pulse";
    } else {
      statusBadgeText = isUserMuted ? "Connected (Muted)" : "Connected";
      statusBadgeColor = "bg-emerald-400 animate-pulse";
    }
  }

  const quality = peer ? peer.connectionQuality : localParticipant?.connectionQuality;
  let qualityText = "Connecting Network...";
  let qualityColor = "text-amber-400 border-amber-500/20 bg-amber-500/10";

  if (quality === ConnectionQuality.Excellent || quality === ConnectionQuality.Good) {
    qualityText = audioHealth?.rttMs != null ? `🟢 Good (${audioHealth.rttMs}ms)` : "🟢 Excellent Connection";
    qualityColor = "text-emerald-400 border-emerald-500/20 bg-emerald-500/10";
  } else if (quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost || (audioHealth?.packetLossPct ?? 0) > 3) {
    qualityText = "🔴 Weak Connection";
    qualityColor = "text-rose-400 border-rose-500/20 bg-rose-500/10";
  }

  const isMutedDisplay = isUserMuted || !isMicrophoneEnabled;

  return (
    <div className="fixed inset-0 z-[999999] bg-slate-950/85 backdrop-blur-xl flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 0 }}
        className="w-full max-w-sm rounded-3xl bg-slate-900 border border-slate-800 p-8 shadow-2xl flex flex-col items-center text-center relative overflow-hidden"
      >
        <div
          className={`absolute -top-24 -right-24 w-56 h-56 rounded-full blur-3xl transition-all ${
            isPeerSpeaking ? "bg-emerald-500/30 scale-125" : "bg-blue-500/15"
          }`}
        />

        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700/80 text-[10px] font-bold text-slate-300 mb-6">
          <span className={`w-2 h-2 rounded-full ${statusBadgeColor}`} />
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          {statusBadgeText}
        </div>

        <div className="relative mb-5">
          <div
            className={`w-24 h-24 rounded-full border-4 transition-all flex items-center justify-center text-4xl font-extrabold uppercase relative z-10 ${
              isPeerSpeaking
                ? "border-emerald-500 scale-105 shadow-emerald-500/20 bg-emerald-900/50 text-emerald-100"
                : "border-slate-800 bg-slate-800 text-slate-200"
            } shadow-2xl`}
          >
            {peerInitial}
          </div>
          <div
            className={`absolute -bottom-1 -right-1 z-20 p-1.5 rounded-full ring-4 ring-slate-900 transition-all ${
              isPeerSpeaking
                ? "bg-emerald-400 text-slate-950 scale-110"
                : "bg-slate-700 text-slate-300"
            }`}
          >
            <Volume2 className={`w-3.5 h-3.5 ${isPeerSpeaking ? "animate-bounce" : ""}`} />
          </div>
        </div>

        <h3 className="text-xl font-extrabold text-white tracking-tight">{peerName}</h3>
        <p className="text-xs text-slate-400 mt-1 font-medium">
          {call.serviceName || "BelConnect Voice Call"}
        </p>

        <div className="mt-2">
          <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${qualityColor}`}>
            {qualityText}
          </span>
        </div>

        <div className="mt-4 mb-6 flex flex-col items-center gap-2">
          {mediaConnectedAtMs !== null && (
            <CallTimer startTime={mediaConnectedAtMs} />
          )}
          {isAudioReady ? (
            <>
              {isPeerSpeaking && (
                <span className="text-[11px] font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full border border-emerald-500/20 animate-pulse">
                  Speaking...
                </span>
              )}
              {isUserSpeaking && !isPeerSpeaking && !isMutedDisplay && (
                <span className="text-[11px] font-bold text-blue-400 bg-blue-500/10 px-2.5 py-0.5 rounded-full border border-blue-500/20">
                  <Mic className="w-3 h-3 inline mr-1" /> Microphone Active
                </span>
              )}
            </>
          ) : (
            <span className="text-xs font-bold text-amber-400 tracking-wider uppercase animate-pulse flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {statusBadgeText}
            </span>
          )}
        </div>

        {!canPlayAudio && roomConnected && (
          <div className="mb-4 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-medium text-center space-y-2">
            <p>Audio playback requires user permission.</p>
            <button
              onClick={() => startAudio()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-xs cursor-pointer shadow"
            >
              <Volume2 className="w-3.5 h-3.5" /> Tap to enable call audio 🔊
            </button>
          </div>
        )}

        {micPermissionError && (
          <div className="mb-4 px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium text-center space-y-2">
            <p>{micPermissionError}</p>
            <button
              onClick={handleRetryMic}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-rose-500 hover:bg-rose-600 text-white font-bold rounded-lg text-xs cursor-pointer shadow"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry Microphone Access
            </button>
          </div>
        )}

        {audioHealth?.phase === "media_failed" && !micPermissionError && (
          <div className="mb-4">
            <button
              onClick={onRetryAudio}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-xs cursor-pointer shadow"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry Audio
            </button>
          </div>
        )}

        <CallControls
          isMuted={isMutedDisplay}
          onToggleMute={handleToggleMute}
          isSpeakerOn={isSpeakerOn}
          onToggleSpeaker={nativeCallBridge.isNative() ? handleToggleSpeaker : undefined}
          onEndCall={onEndCall}
          callId={call.id}
        />
      </motion.div>
    </div>
  );
}

export default function LiveKitVoiceCall({
  call,
  livekit,
  currentUserId,
  onEndCall,
  onRequestFreshToken,
  prewarmOnly = false
}: LiveKitVoiceCallProps) {
  const [connectError, setConnectError] = useState<string | null>(null);
  const [mediaRetryGeneration, setMediaRetryGeneration] = useState<number>(0);
  const [isRecoveringSession, setIsRecoveringSession] = useState<boolean>(false);
  const [isUserMuted, setIsUserMuted] = useState<boolean>(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState<boolean>(false);
  const [mediaConnectedAtMs, setMediaConnectedAtMs] = useState<number | null>(null);
  const [ownedByAnotherTab, setOwnedByAnotherTab] = useState<boolean>(false);

  const intentionalDisconnectRef = useRef<boolean>(false);
  const userMutedRef = useRef<boolean>(false);
  const disconnectRecoveryAttemptsRef = useRef<number>(0);
  const mediaConnectedAtRef = useRef<number | null>(null);

  // Reset per-call state only when call.id changes
  useEffect(() => {
    intentionalDisconnectRef.current = false;
    disconnectRecoveryAttemptsRef.current = 0;
    userMutedRef.current = false;
    mediaConnectedAtRef.current = null;
    setIsUserMuted(false);
    setIsSpeakerOn(false);
    setConnectError(null);
    setIsRecoveringSession(false);
    setMediaConnectedAtMs(null);
    setOwnedByAnotherTab(false);
  }, [call.id]);

  // Multi-tab media ownership lock
  useEffect(() => {
    if (prewarmOnly || !call.id || !currentUserId) return;

    const acquired = tryAcquireCallMediaOwnership(call.id, currentUserId);
    if (!acquired && isCallMediaOwnedByAnotherTab(call.id, currentUserId)) {
      setOwnedByAnotherTab(true);
      return;
    }
    setOwnedByAnotherTab(false);

    const heartbeat = setInterval(() => {
      const stillOwner = renewCallMediaOwnership(call.id, currentUserId);
      if (!stillOwner) {
        setOwnedByAnotherTab(true);
      }
    }, 3000);

    const unsubscribe = subscribeToCallMediaOwnership(call.id, currentUserId, () => {
      setOwnedByAnotherTab(true);
    });

    return () => {
      clearInterval(heartbeat);
      unsubscribe();
      releaseCallMediaOwnership(call.id, currentUserId);
    };
  }, [call.id, currentUserId, prewarmOnly]);

  useEffect(() => {
    if (!prewarmOnly) {
      callAudioManager.stopAll();
    }
    suppressMediaSession();
    return () => {
      suppressMediaSession();
    };
  }, [prewarmOnly]);

  const handleLatchMediaConnectedAt = useCallback(() => {
    if (mediaConnectedAtRef.current === null) {
      const ts = Date.now();
      mediaConnectedAtRef.current = ts;
      setMediaConnectedAtMs(ts);
    }
  }, []);

  const handleResetRecoveryCount = useCallback(() => {
    disconnectRecoveryAttemptsRef.current = 0;
    setIsRecoveringSession(false);
  }, []);

  const handleSwitchCallHere = useCallback(() => {
    forceTakeOverCallMediaOwnership(call.id, currentUserId);
    setOwnedByAnotherTab(false);
    setConnectError(null);
    setMediaRetryGeneration((prev) => prev + 1);
  }, [call.id, currentUserId]);

  const handleRoomDisconnected = useCallback(async (reason?: DisconnectReason) => {
    suppressMediaSession();
    if (intentionalDisconnectRef.current) {
      callAudioManager.playCallEndedSound();
      onEndCall();
      return;
    }

    if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
      console.warn("[LIVEKIT_OWNERSHIP] Disconnected due to duplicate identity on another tab/device.");
      setOwnedByAnotherTab(true);
      setIsRecoveringSession(false);
      return;
    }

    if (disconnectRecoveryAttemptsRef.current < MAX_ROOM_RECOVERY_ATTEMPTS) {
      disconnectRecoveryAttemptsRef.current += 1;
      setIsRecoveringSession(true);
      console.warn(
        `[LIVEKIT_RECOVERY] Unexpected room disconnect (reason=${reason ?? "unknown"}); attempting recovery ${disconnectRecoveryAttemptsRef.current}/${MAX_ROOM_RECOVERY_ATTEMPTS}`
      );
      if (onRequestFreshToken) {
        await onRequestFreshToken().catch(() => null);
      }
      setTimeout(() => {
        if (!intentionalDisconnectRef.current) {
          setMediaRetryGeneration((prev) => prev + 1);
        }
      }, 1000);
      return;
    }

    setIsRecoveringSession(false);
    setConnectError("Voice connection was interrupted. Tap Retry Audio to reconnect.");
  }, [onEndCall, onRequestFreshToken]);

  const handleUserHangup = useCallback(() => {
    intentionalDisconnectRef.current = true;
    releaseCallMediaOwnership(call.id, currentUserId);
    suppressMediaSession();
    onEndCall();
  }, [call.id, currentUserId, onEndCall]);

  const handleRetryAudio = useCallback(async () => {
    // Preserve intentional mute state (userMutedRef.current) across Retry Audio
    setConnectError(null);
    disconnectRecoveryAttemptsRef.current = 0;
    setIsRecoveringSession(true);
    if (onRequestFreshToken) {
      await onRequestFreshToken().catch(() => null);
    }
    setMediaRetryGeneration((prev) => prev + 1);
  }, [onRequestFreshToken]);

  if (ownedByAnotherTab && !prewarmOnly) {
    return (
      <div className="fixed inset-0 z-[999999] bg-slate-950/85 backdrop-blur-xl flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl text-white text-center shadow-xl max-w-md space-y-4">
          <div className="w-12 h-12 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center mx-auto">
            <ArrowRightLeft className="w-6 h-6" />
          </div>
          <h4 className="text-base font-bold text-white">Call Active in Another Tab or Device</h4>
          <p className="text-xs text-slate-300 leading-relaxed">
            Your voice call is currently active in another tab or device. You can switch audio to this tab or end the call.
          </p>
          <div className="flex justify-center gap-3">
            <button
              onClick={handleSwitchCallHere}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" /> Switch Call Here
            </button>
            <button
              onClick={handleUserHangup}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl shadow cursor-pointer"
            >
              <PhoneOff className="w-3.5 h-3.5" /> End Call
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!livekit || !livekit.roomName || !livekit.serverUrl || !livekit.participantToken) {
    return (
      <ConnectingCallOverlay
        call={call}
        currentUserId={currentUserId}
        onEndCall={handleUserHangup}
        statusLabel={isRecoveringSession ? "Reconnecting..." : "Connecting audio..."}
      />
    );
  }

  const roomName = livekit.roomName;
  const mediaSessionKey = `${call.id}:${roomName}:${currentUserId}:${mediaRetryGeneration}`;

  if (connectError) {
    return (
      <div className="fixed inset-0 z-[999999] bg-slate-950/85 backdrop-blur-xl flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl text-white text-center shadow-xl max-w-md space-y-4">
          <div className="w-12 h-12 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h4 className="text-base font-bold text-white">Connection Error</h4>
          <p className="text-xs text-slate-300 leading-relaxed">
            {connectError}
          </p>
          <div className="flex justify-center gap-3">
            <button
              onClick={() => void handleRetryAudio()}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold rounded-xl shadow cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry Audio
            </button>
            <button
              onClick={handleUserHangup}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl shadow cursor-pointer"
            >
              <PhoneOff className="w-3.5 h-3.5" /> Close Call
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <LiveKitRoom
      key={mediaSessionKey}
      serverUrl={livekit.serverUrl}
      token={livekit.participantToken}
      options={LIVEKIT_ROOM_OPTIONS}
      connect={true}
      audio={!prewarmOnly && !isUserMuted}
      video={false}
      onDisconnected={(reason) => {
        if (prewarmOnly) return;
        void handleRoomDisconnected(reason);
      }}
      onError={(err) => {
        const msg = err?.message || "";
        console.error("[LIVEKIT_ERROR]", {
          name: err?.name,
          message: msg,
          roomName: livekit.roomName,
          callId: call.id
        });
        if (!prewarmOnly && !msg.includes("Client initiated disconnect")) {
          setConnectError(msg || "LiveKit connection error");
        }
      }}
    >
      {!prewarmOnly && <RoomAudioRenderer volume={1.0} />}
      {!prewarmOnly && (
        <LiveKitVoiceContent
          call={call}
          currentUserId={currentUserId}
          onEndCall={handleUserHangup}
          isUserMuted={isUserMuted}
          userMutedRef={userMutedRef}
          onSetUserMuted={setIsUserMuted}
          isSpeakerOn={isSpeakerOn}
          onSetSpeakerOn={setIsSpeakerOn}
          isRecoveringSession={isRecoveringSession}
          onResetRecoveryCount={handleResetRecoveryCount}
          mediaConnectedAtMs={mediaConnectedAtMs}
          onLatchMediaConnectedAt={handleLatchMediaConnectedAt}
          onRetryAudio={() => void handleRetryAudio()}
        />
      )}
    </LiveKitRoom>
  );
}
