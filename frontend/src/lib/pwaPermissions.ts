"use client";

import { Capacitor } from "@capacitor/core";
import {
  getWebPushStatus,
  registerAndSubscribeUser,
  syncExistingWebPushSubscription
} from "@/lib/registerSW";

export type PWAPermissionKey = "notifications" | "location" | "microphone" | "files";
export type PWAPermissionStatus = "enabled" | "not_enabled" | "blocked" | "unsupported";

export const PWA_PERM_SETUP_STORAGE_KEY = "belconnect_pwa_perm_setup_state";

export interface RuntimePWAContext {
  isNativeCapacitor: boolean;
  isStandalonePWA: boolean;
  isIOS: boolean;
}

export function detectRuntimeContext(): RuntimePWAContext {
  if (typeof window === "undefined") {
    return { isNativeCapacitor: false, isStandalonePWA: false, isIOS: false };
  }

  let isNativeCapacitor = false;
  try {
    isNativeCapacitor =
      Capacitor.isNativePlatform() ||
      Boolean((window as any).Capacitor?.isNativePlatform?.()) ||
      ((window as any).Capacitor?.getPlatform?.() !== "web" && Boolean((window as any).Capacitor));
  } catch {
    isNativeCapacitor = false;
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  let isStandalonePWA = false;
  try {
    isStandalonePWA =
      !isNativeCapacitor &&
      (window.matchMedia?.("(display-mode: standalone)")?.matches ||
        (window.navigator as any).standalone === true ||
        document.referrer.includes("android-app://"));
  } catch {
    isStandalonePWA = false;
  }

  return { isNativeCapacitor, isStandalonePWA, isIOS };
}

export function mapPermissionState(state?: string | null): PWAPermissionStatus {
  if (state === "granted") return "enabled";
  if (state === "denied") return "blocked";
  if (state === "prompt" || state === "default") return "not_enabled";
  return "not_enabled";
}

export function hasDismissedFirstRunSetup(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = localStorage.getItem(PWA_PERM_SETUP_STORAGE_KEY);
    return val === "completed" || val === "skipped";
  } catch {
    return false;
  }
}

export function markFirstRunSetup(state: "completed" | "skipped"): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PWA_PERM_SETUP_STORAGE_KEY, state);
  } catch {}
}

export function clearFirstRunSetupState(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(PWA_PERM_SETUP_STORAGE_KEY);
  } catch {}
}

export function getBlockedInstructions(key: PWAPermissionKey, isIOS: boolean): string {
  if (isIOS) {
    switch (key) {
      case "notifications":
        return "On iPhone, open Settings → Notifications → BelConnect (or Safari Websites) and enable Allow Notifications.";
      case "location":
        return "On iPhone, open Settings → Privacy & Security → Location Services → Safari Websites and set to 'While Using the App'.";
      case "microphone":
        return "On iPhone, open Settings → Safari → Microphone (or the 'aA' / site settings menu) and allow Microphone access.";
      case "files":
        return "File and photo selection uses the native iOS picker when you tap an upload button.";
    }
  }

  switch (key) {
    case "notifications":
      return "Notifications are blocked. Open your browser's Site Settings (lock icon in the address bar) or Device App Settings and allow Notifications.";
    case "location":
      return "Location is blocked. Open your browser's Site Settings or Device Settings and allow Location for BelConnect.";
    case "microphone":
      return "Microphone is blocked. Open your browser's Site Settings or Device Settings and allow Microphone for voice calls.";
    case "files":
      return "File access uses your device's native file picker when you choose a photo or document to upload.";
  }
}

async function queryBrowserPermission(name: "geolocation" | "microphone"): Promise<PWAPermissionStatus> {
  if (typeof navigator === "undefined") return "unsupported";

  if (name === "geolocation" && !("geolocation" in navigator)) {
    return "unsupported";
  }
  if (name === "microphone" && (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)) {
    return "unsupported";
  }

  try {
    if (navigator.permissions && typeof navigator.permissions.query === "function") {
      const result = await navigator.permissions.query({ name: name as PermissionName });
      return mapPermissionState(result?.state);
    }
  } catch {
    // Safari / WebKit may throw on permissions.query('microphone') — treat as promptable
  }

  return "not_enabled";
}

export async function getAllPWAPermissionStatuses(): Promise<Record<PWAPermissionKey, PWAPermissionStatus>> {
  const [webPush, location, microphone] = await Promise.all([
    getWebPushStatus(),
    queryBrowserPermission("geolocation"),
    queryBrowserPermission("microphone")
  ]);

  let notifications: PWAPermissionStatus = "not_enabled";
  if (!webPush.supported) {
    notifications = "unsupported";
  } else if (webPush.permission === "denied") {
    notifications = "blocked";
  } else if (webPush.permission === "granted" && webPush.subscribed) {
    notifications = "enabled";
  } else {
    notifications = "not_enabled";
  }

  let files: PWAPermissionStatus = "unsupported";
  if (typeof document !== "undefined") {
    try {
      const input = document.createElement("input");
      input.type = "file";
      files = "files" in input ? "enabled" : "unsupported";
    } catch {
      files = "unsupported";
    }
  }

  return { notifications, location, microphone, files };
}

export async function syncNotificationsIfGranted(userId?: string): Promise<boolean> {
  if (!userId) return false;
  return syncExistingWebPushSubscription(userId);
}

export async function requestPWAPermission(
  key: PWAPermissionKey,
  userId?: string
): Promise<{ status: PWAPermissionStatus; message?: string }> {
  if (key === "notifications") {
    const pushState = await getWebPushStatus();
    if (!pushState.supported) {
      return {
        status: "unsupported",
        message:
          pushState.isIOS && !pushState.isStandalone
            ? "Install BelConnect via Share → Add to Home Screen first to enable notifications on iPhone."
            : "Web Push notifications are not supported in this browser."
      };
    }
    if (!userId) {
      return {
        status: pushState.permission === "denied" ? "blocked" : "not_enabled",
        message: "Please sign in first to link incoming-call notifications to your account."
      };
    }
    const ok = await registerAndSubscribeUser(userId);
    const updated = await getWebPushStatus();
    if (updated.permission === "denied") {
      return { status: "blocked" };
    }
    return {
      status: ok && updated.subscribed ? "enabled" : "not_enabled",
      message: ok ? "Incoming-call and booking notifications enabled." : undefined
    };
  }

  if (key === "location") {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      return { status: "unsupported" };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        () => {
          resolve({ status: "enabled", message: "Location permission granted." });
        },
        (err) => {
          if (err?.code === 1) {
            resolve({ status: "blocked" });
          } else {
            resolve({
              status: "not_enabled",
              message: "Could not confirm location right now. You can try again when booking."
            });
          }
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  if (key === "microphone") {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return { status: "unsupported" };
    }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      return { status: "enabled", message: "Microphone ready for voice calls." };
    } catch (err: any) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        return { status: "blocked" };
      }
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        return { status: "unsupported", message: "No microphone detected on this device." };
      }
      return { status: "not_enabled" };
    } finally {
      if (stream) {
        try {
          stream.getTracks().forEach((track) => track.stop());
        } catch {}
      }
    }
  }

  // Photos & Files: native file picker
  return {
    status: "enabled",
    message: "Native file & photo picker is ready whenever you upload a profile photo or resume."
  };
}
