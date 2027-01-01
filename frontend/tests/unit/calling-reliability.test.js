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

test("LiveKit tokens are strictly isolated per participant and unique per callId", async () => {
  const prevUrl = process.env.LIVEKIT_URL;
  const prevKey = process.env.LIVEKIT_API_KEY;
  const prevSecret = process.env.LIVEKIT_API_SECRET;
  try {
    process.env.LIVEKIT_URL = "wss://example.livekit.cloud";
    process.env.LIVEKIT_API_KEY = "APIKeyTest12345";
    process.env.LIVEKIT_API_SECRET = "SecretKeyTestMustBeLongEnoughForJwtSigning12345";

    assert.notEqual(generateLiveKitRoomName("call-1"), generateLiveKitRoomName("call-2"));

    const caller = await generateLiveKitToken("call-abc", "cust-1", "Customer");
    const receiver = await generateLiveKitToken("call-abc", "prov-1", "Provider");

    assert.equal(caller.roomName, "cityconnect-call-call-abc");
    assert.equal(receiver.roomName, "cityconnect-call-call-abc");
    assert.notEqual(caller.participantToken, receiver.participantToken);
    assert.equal(caller.identity, "cust-1");
    assert.equal(receiver.identity, "prov-1");

    const decode = (jwt) => JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    const callerClaims = decode(caller.participantToken);
    const receiverClaims = decode(receiver.participantToken);

    assert.equal(callerClaims.sub, "cust-1");
    assert.equal(receiverClaims.sub, "prov-1");
    assert.equal(callerClaims.video.room, "cityconnect-call-call-abc");
    assert.equal(receiverClaims.video.room, "cityconnect-call-call-abc");
  } finally {
    if (prevUrl === undefined) delete process.env.LIVEKIT_URL; else process.env.LIVEKIT_URL = prevUrl;
    if (prevKey === undefined) delete process.env.LIVEKIT_API_KEY; else process.env.LIVEKIT_API_KEY = prevKey;
    if (prevSecret === undefined) delete process.env.LIVEKIT_API_SECRET; else process.env.LIVEKIT_API_SECRET = prevSecret;
  }
});

test("Signaling server and CallProvider never relay another participant's LiveKit token", () => {
  const serverJs = fs.readFileSync(path.join(REPO_ROOT, "backend/src/server.js"), "utf8");
  assert.match(serverJs, /livekit:\s*_ignoredClientToken/);

  const callProvider = fs.readFileSync(path.join(FRONTEND_ROOT, "src/components/calls/CallProvider.tsx"), "utf8");
  assert.doesNotMatch(callProvider, /socketRef\.current\.emit\("call:accept",\s*\{\s*call:\s*data\.call,\s*livekit:/);
  assert.doesNotMatch(callProvider, /bc\.postMessage\(\{\s*type:\s*"call:accept",\s*call:\s*data\.call,\s*livekit:/);
  assert.match(callProvider, /d\.identity && d\.identity !== uid/);

  const tokenRoute = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/api/livekit/token/route.ts"), "utf8");
  assert.match(tokenRoute, /ACTIVE_MEDIA_STATUSES/);
  assert.match(tokenRoute, /generateLiveKitToken\(call\.id,\s*authUser\.userId\)/);

  const activeRoute = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/api/calls/active/route.ts"), "utf8");
  assert.match(activeRoute, /status:\s*503/);
  assert.match(activeRoute, /generateLiveKitToken\(call\.id,\s*userId\)/);

  const endRoute = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/api/calls/[id]/end/route.ts"), "utf8");
  assert.match(endRoute, /deleteLiveKitRoom/);
});

test("LiveKitVoiceCall configures audioCaptureDefaults, 25s peer recovery, and mute preservation", () => {
  const lkFile = fs.readFileSync(path.join(FRONTEND_ROOT, "src/components/calls/LiveKitVoiceCall.tsx"), "utf8");
  assert.match(lkFile, /echoCancellation:\s*true/);
  assert.match(lkFile, /noiseSuppression:\s*true/);
  assert.match(lkFile, /autoGainControl:\s*true/);
  assert.match(lkFile, /channelCount:\s*1/);
  assert.match(lkFile, /PEER_RECOVERY_GRACE_MS\s*=\s*25_000/);
  assert.match(lkFile, /userMutedRef\.current/);
  assert.match(lkFile, /micRecoveryInFlightRef\.current/);
  assert.match(lkFile, /hasConnectedMediaOnce/);
  assert.match(lkFile, /nativeCallBridge\.isNative\(\)\s*\?\s*handleToggleSpeaker\s*:\s*undefined/);
});

test("collectCallAudioStats distinguishes intentional mute from media failures", async () => {
  const mutedHealthy = await collectCallAudioStats({
    connectionState: "connected",
    localParticipant: undefined,
    remoteParticipant: { audioTrackPublications: new Map(), connectionQuality: "excellent" },
    remoteAudioSubscribed: true,
    canPlayAudio: true,
    isUserMuted: true,
    isPeerReconnecting: false,
    micPermissionError: null,
  });
  assert.equal(mutedHealthy.isMediaHealthy, true);
  assert.equal(mutedHealthy.statusMessage, "Connected (Muted)");

  const noRemoteAudio = await collectCallAudioStats({
    connectionState: "connected",
    localParticipant: undefined,
    remoteParticipant: { audioTrackPublications: new Map(), connectionQuality: "good" },
    remoteAudioSubscribed: false,
    canPlayAudio: true,
    isUserMuted: false,
    isPeerReconnecting: false,
    micPermissionError: null,
  });
  assert.equal(noRemoteAudio.isMediaHealthy, false);
  assert.equal(noRemoteAudio.statusMessage, "Waiting for remote audio...");
});

test("Android CallService is idempotent per callId and preserves/reports speaker route", () => {
  const serviceJava = fs.readFileSync(
    path.join(REPO_ROOT, "android/app/src/main/java/com/cityconnect/app/BelConnectCallService.java"),
    "utf8"
  );
  assert.match(serviceJava, /isRunning && callId != null && callId\.equals\(activeServiceCallId\)/);
  assert.match(serviceJava, /currentSpeakerEnabled/);

  const pluginJava = fs.readFileSync(
    path.join(REPO_ROOT, "android/app/src/main/java/com/cityconnect/app/BelConnectCallPlugin.java"),
    "utf8"
  );
  assert.match(pluginJava, /ret\.put\("success",\s*applied\)/);
});
