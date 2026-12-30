import crypto from "crypto";
import { isTurnstileEnabled } from "./rateLimitConfig";
import { getClientIp, memoryFallbackStore, resolveStore } from "./rateLimitCore";

export interface TurnstileVerificationResult {
  required: boolean;
  verified: boolean;
  error?: string;
}

/**
 * Optional, feature-flagged Cloudflare Turnstile verification.
 * Disabled by default unless TURNSTILE_ENABLED=true and TURNSTILE_SECRET_KEY are configured.
 * Prevents single-use token replay via the shared rate-limit store.
 */
export async function verifyOptionalTurnstileToken(
  request: Request,
  token: unknown,
  riskTriggered: boolean
): Promise<TurnstileVerificationResult> {
  if (!riskTriggered || !isTurnstileEnabled()) {
    return { required: false, verified: true };
  }

  const secret = (process.env.TURNSTILE_SECRET_KEY || "").trim();
  const cleanToken = typeof token === "string" ? token.trim() : "";
  if (!cleanToken) {
    return {
      required: true,
      verified: false,
      error: "Additional security verification is required. Please complete the verification challenge."
    };
  }

  const tokenHash = crypto.createHash("sha256").update(cleanToken).digest("hex");
  const replayKey = `rl:turnstile:used:${tokenHash}`;
  const store = resolveStore();

  try {
    const existing = await store.get(replayKey);
    if (existing.points > 0) {
      return {
        required: true,
        verified: false,
        error: "Security verification token has already been used. Please try again."
      };
    }
  } catch {
    const mem = await memoryFallbackStore.get(replayKey);
    if (mem.points > 0) {
      return {
        required: true,
        verified: false,
        error: "Security verification token has already been used. Please try again."
      };
    }
  }

  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", cleanToken);
    const ip = getClientIp(request);
    if (ip && !ip.startsWith("anon_req_")) {
      form.set("remoteip", ip);
    }

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5000)
    });

    const data = await res.json().catch(() => ({ success: false }));
    if (!res.ok || !data?.success) {
      return {
        required: true,
        verified: false,
        error: "Security verification failed. Please try again."
      };
    }

    try {
      await store.increment(replayKey, 10 * 60);
    } catch {
      await memoryFallbackStore.increment(replayKey, 10 * 60).catch(() => {});
    }

    return { required: true, verified: true };
  } catch {
    return {
      required: true,
      verified: false,
      error: "Security verification service unavailable. Please try again."
    };
  }
}
