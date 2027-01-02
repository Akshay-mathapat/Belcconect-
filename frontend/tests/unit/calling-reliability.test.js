import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const FRONTEND_ROOT = path.resolve(process.cwd());
const REPO_ROOT = path.resolve(FRONTEND_ROOT, "..");

function loadTsModule(relPath) {
  const cache = new Map();
  function load(absPath) {
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const source = fs.readFileSync(absPath, "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: absPath,
    }).outputText;

    const mod = { exports: {} };
    cache.set(absPath, mod);

    const localRequire = (specifier) => {
      if (specifier.startsWith(".")) {
        const base = path.resolve(path.dirname(absPath), specifier);
        for (const cand of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`]) {
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
            return cand.endsWith(".ts") || cand.endsWith(".tsx") ? load(cand) : require(cand);
          }
        }
      }
      return require(specifier);
    };

    const fn = new vm.Script(
      `(function(exports, require, module, __filename, __dirname) { ${transpiled}\n})`,
      { filename: absPath }
    ).runInThisContext();
    fn(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
    return mod.exports;
  }
  return load(path.resolve(FRONTEND_ROOT, relPath));
}

const { generateLiveKitRoomName, generateLiveKitToken } = loadTsModule("src/lib/livekitToken.ts");
const { collectCallAudioStats } = loadTsModule("src/lib/callDiagnostics.ts");
const ownership = loadTsModule("src/lib/callMediaOwnership.ts");

function makeStatsMap(entries) {
  return new Map(entries.map((entry, idx) => [`stat-${idx}`, entry]));
}

test("1-4) Same room per call, distinct participant tokens, unique rooms per call on same booking, and enquiry calls", async () => {
  const prevUrl = process.env.LIVEKIT_URL;
  const prevKey = process.env.LIVEKIT_API_KEY;
  const prevSecret = process.env.LIVEKIT_API_SECRET;
  try {
    process.env.LIVEKIT_URL = "wss://example.livekit.cloud";
    process.env.LIVEKIT_API_KEY = "APIKeyTest12345";
    process.env.LIVEKIT_API_SECRET = "SecretKeyTestMustBeLongEnoughForJwtSigning12345";

    const callerBooking = await generateLiveKitToken("call-booking-1", "cust-1", "Customer");
    const receiverBooking = await generateLiveKitToken("call-booking-1", "prov-1", "Provider");
    const secondCallSameBooking = await generateLiveKitToken("call-booking-2", "cust-1", "Customer");
    const enquiryCall = await generateLiveKitToken("call-enquiry-1", "cust-1", "Customer");

    assert.equal(callerBooking.roomName, receiverBooking.roomName);
    assert.notEqual(callerBooking.participantToken, receiverBooking.participantToken);
    assert.notEqual(callerBooking.roomName, secondCallSameBooking.roomName);
    assert.equal(enquiryCall.roomName, "cityconnect-call-call-enquiry-1");

    const decode = (jwt) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    const cClaims = decode(callerBooking.participantToken);
    const rClaims = decode(receiverBooking.participantToken);
    assert.equal(cClaims.sub, "cust-1");
    assert.equal(rClaims.sub, "prov-1");
    assert.equal(cClaims.video.room, rClaims.video.room);
  } finally {
    if (prevUrl === undefined) delete process.env.LIVEKIT_URL; else process.env.LIVEKIT_URL = prevUrl;
    if (prevKey === undefined) delete process.env.LIVEKIT_API_KEY; else process.env.LIVEKIT_API_KEY = prevKey;
    if (prevSecret === undefined) delete process.env.LIVEKIT_API_SECRET; else process.env.LIVEKIT_API_SECRET = prevSecret;
  }
});

test("5-11) Token recovery guards, authorization, and stale Socket.IO event isolation", () => {
  const serverJs = fs.readFileSync(path.join(REPO_ROOT, "backend/src/server.js"), "utf8");
  assert.match(serverJs, /livekit:\s*_ignoredClientToken/);
  assert.match(serverJs, /userId !== authorizedCall\.receiver_id/);
  assert.match(serverJs, /authorizedCall\.status !== "ACCEPTED" && authorizedCall\.status !== "CONNECTED"/);

  const callProvider = fs.readFileSync(path.join(FRONTEND_ROOT, "src/components/calls/CallProvider.tsx"), "utf8");
  assert.match(callProvider, /inFlightTokenPromisesRef/);
  assert.match(callProvider, /AbortController/);
  assert.match(callProvider, /latestActiveId !== callId/);
  assert.match(callProvider, /d\.roomName !== expectedRoom/);
  assert.match(callProvider, /processedTerminalCallIdsRef\.current\.has\(call\.id\)/);
  assert.doesNotMatch(callProvider, /socketRef\.current\.emit\("call:accept",\s*\{\s*call:\s*data\.call,\s*livekit:/);

  const callsRoute = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/api/calls/route.ts"), "utf8");
  assert.doesNotMatch(callsRoute, /generateLiveKitToken\(bookingId,/);

  const callByIdRoute = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/api/calls/[id]/route.ts"), "utf8");
  assert.doesNotMatch(callByIdRoute, /generateLiveKitToken\(call\.bookingId \|\| call\.id/);

  const tokenRoute = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/api/livekit/token/route.ts"), "utf8");
  assert.match(tokenRoute, /ACTIVE_MEDIA_STATUSES/);
  assert.match(tokenRoute, /status:\s*403/);
  assert.match(tokenRoute, /status:\s*409/);
});

test("12-15) Audio health monitoring distinguishes missing mic, intentional mute, silence/DTX, and consecutive stall", async () => {
  // Missing mic publication when unmuted -> microphone_connecting (not healthy)
  const missingMic = await collectCallAudioStats({
    connectionState: "connected",
    localParticipant: undefined,
    remoteParticipant: { identity: "prov-1", audioTrackPublications: new Map(), connectionQuality: "excellent" },
    remoteAudioSubscribed: true,
    canPlayAudio: true,
    isUserMuted: false,
    isPeerReconnecting: false,
    micPermissionError: null,
  });
  assert.equal(missingMic.isMediaHealthy, false);
  assert.equal(missingMic.phase, "microphone_connecting");

  // Intentional mute -> intentionally_muted (healthy)
  const muted = await collectCallAudioStats({
    connectionState: "connected",
    localParticipant: undefined,
    remoteParticipant: { identity: "prov-1", audioTrackPublications: new Map(), connectionQuality: "excellent" },
    remoteAudioSubscribed: true,
    canPlayAudio: true,
    isUserMuted: true,
    isPeerReconnecting: false,
    micPermissionError: null,
  });
  assert.equal(muted.isMediaHealthy, true);
  assert.equal(muted.phase, "intentionally_muted");

  // Normal DTX silence with live track -> connected_media_ready (not failure even if delta == 0)
  const liveMicPub = {
    isMuted: false,
    track: {
      mediaStreamTrack: { readyState: "live", enabled: true },
      getRTCStatsReport: async () =>
        makeStatsMap([
          { type: "outbound-rtp", kind: "audio", bytesSent: 1200, packetsSent: 20 },
          { type: "remote-inbound-rtp", kind: "audio", roundTripTime: 0.045, fractionLost: 0, jitter: 0.004 },
          { type: "transport", iceState: "connected" },
        ]),
    },
  };
  const dtxSilence = await collectCallAudioStats({
    connectionState: "connected",
    localParticipant: { getTrackPublication: () => liveMicPub, connectionQuality: "excellent" },
    remoteParticipant: { identity: "prov-1", audioTrackPublications: new Map(), connectionQuality: "excellent" },
    remoteAudioSubscribed: true,
    canPlayAudio: true,
    isUserMuted: false,
    isPeerReconnecting: false,
    micPermissionError: null,
    prevSample: { outboundAudioBytes: 1200, inboundAudioBytes: 800, outboundAudioPackets: 20, inboundAudioPackets: 15 },
    consecutiveStallCount: 3,
  });
  assert.equal(dtxSilence.isMediaHealthy, true);
  assert.equal(dtxSilence.phase, "connected_media_ready");
  assert.equal(dtxSilence.rttMs, 45);

  // Ended track + consecutive stall -> media_failed
  const endedMicPub = {
    isMuted: false,
    track: {
      mediaStreamTrack: { readyState: "ended", enabled: false },
      getRTCStatsReport: async () =>
        makeStatsMap([{ type: "outbound-rtp", kind: "audio", bytesSent: 1200, packetsSent: 20 }]),
    },
  };
  const stalled = await collectCallAudioStats({
    connectionState: "connected",
    localParticipant: { getTrackPublication: () => endedMicPub, connectionQuality: "good" },
    remoteParticipant: { identity: "prov-1", audioTrackPublications: new Map(), connectionQuality: "good" },
    remoteAudioSubscribed: true,
    canPlayAudio: true,
    isUserMuted: false,
    isPeerReconnecting: false,
    micPermissionError: null,
    prevSample: { outboundAudioBytes: 1200, inboundAudioBytes: 800, outboundAudioPackets: 20, inboundAudioPackets: 15 },
    consecutiveStallCount: 2,
  });
  assert.equal(stalled.isMediaHealthy, false);
  assert.equal(stalled.phase, "media_failed");
});

test("16-19) Multi-tab media ownership, CallTimer persistence, and stale call reconciliation", () => {
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    assert.equal(ownership.tryAcquireCallMediaOwnership("call-99", "user-1"), true);
    assert.equal(ownership.isCallMediaOwnedByAnotherTab("call-99", "user-1"), false);

    // Simulate another tab holding a fresh lock
    store.set(
      "belconnect_call_media_owner_call-99_user-1",
      JSON.stringify({ tabId: "other-tab-id", updatedAt: Date.now() })
    );
    assert.equal(ownership.isCallMediaOwnedByAnotherTab("call-99", "user-1"), true);
    assert.equal(ownership.tryAcquireCallMediaOwnership("call-99", "user-1"), false);

    // Intentional takeover
    ownership.forceTakeOverCallMediaOwnership("call-99", "user-1");
    assert.equal(ownership.isCallMediaOwnedByAnotherTab("call-99", "user-1"), false);

    ownership.releaseCallMediaOwnership("call-99", "user-1");
    assert.equal(store.has("belconnect_call_media_owner_call-99_user-1"), false);
  } finally {
    globalThis.window = prevWindow;
  }

  const callsLib = fs.readFileSync(path.join(FRONTEND_ROOT, "src/lib/calls.ts"), "utf8");
  assert.match(callsLib, /isLiveKitRoomEmpty/);
  assert.match(callsLib, /CALL_RECONCILE/);

  const callTimer = fs.readFileSync(path.join(FRONTEND_ROOT, "src/components/calls/CallTimer.tsx"), "utf8");
  assert.match(callTimer, /resolveStartMs\(startTime\)/);

  const lkVoice = fs.readFileSync(path.join(FRONTEND_ROOT, "src/components/calls/LiveKitVoiceCall.tsx"), "utf8");
  assert.match(lkVoice, /DisconnectReason\.DUPLICATE_IDENTITY/);
  assert.match(lkVoice, /PEER_RECOVERY_GRACE_MS\s*=\s*25_000/);
  assert.match(lkVoice, /mediaConnectedAtMs/);
});

test("20) Android CallService is idempotent per callId, handles AUDIOFOCUS_GAIN, and preserves route", () => {
  const serviceJava = fs.readFileSync(
    path.join(REPO_ROOT, "android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java"),
    "utf8"
  );
  assert.match(serviceJava, /isRunning && callId != null && callId\.equals\(activeServiceCallId\)/);
  assert.match(serviceJava, /currentSpeakerEnabled/);
  assert.match(serviceJava, /AudioManager\.AUDIOFOCUS_GAIN/);
  assert.doesNotMatch(serviceJava, /setStreamVolume/);

  const pluginJava = fs.readFileSync(
    path.join(REPO_ROOT, "android/app/src/main/java/com/cityconnect/app/BelConnectCallPlugin.java"),
    "utf8"
  );
  assert.match(pluginJava, /ret\.put\("success",\s*applied\)/);
});
