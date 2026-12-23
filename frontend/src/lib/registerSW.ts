"use client";

import { authFetch, getClientToken } from "@/lib/authFetch";

export const WEB_PUSH_OPT_IN_KEY = "belconnect_web_push_enabled";

/**
 * Converts a base64 string to a Uint8Array required for Web Push applicationServerKey.
 */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function waitForReadyRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration("/");
    const reg = existing || (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
    const readyReg = await Promise.race<ServiceWorkerRegistration>([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration>((resolve) => setTimeout(() => resolve(reg), 2500))
    ]);
    return readyReg || reg;
  } catch {
    return null;
  }
}

/**
 * Registers the Service Worker, requests notification permission on user action,
 * subscribes the client to Web Push, and posts subscription to backend API.
 */
export async function registerAndSubscribeUser(userId: string): Promise<boolean> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    console.warn("[WebPush] Service Worker or Push Messaging is not supported in this browser.");
    return false;
  }

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!vapidPublicKey) {
    console.warn("[WebPush] NEXT_PUBLIC_VAPID_PUBLIC_KEY is not defined in environment.");
    return false;
  }

  try {
    const registration = await waitForReadyRegistration();
    if (!registration) return false;

    const permission = await Notification.requestPermission().catch(() => "default");
    if (permission !== "granted") {
      console.warn("[WebPush] Notification permission not granted by user.");
      return false;
    }

    let subscription = await registration.pushManager.getSubscription().catch(() => null);

    if (!subscription) {
      try {
        const convertedVapidKey = urlBase64ToUint8Array(vapidPublicKey);
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey as unknown as BufferSource
        });
      } catch (subError: any) {
        console.warn("[WebPush] Push service registration skipped/unavailable:", subError?.message || subError);
        return false;
      }
    }

    if (!subscription) return false;

    try {
      localStorage.setItem(WEB_PUSH_OPT_IN_KEY, "true");
    } catch {}

    const token = getClientToken();
    if (!token && !userId) {
      console.warn("[WebPush] No authenticated token available. Skipping push subscription registration.");
      return false;
    }

    const res = await authFetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        subscription: subscription.toJSON()
      })
    }).catch(() => null);

    if (res && res.ok) {
      console.log("[WebPush] Successfully subscribed user to push notifications:", userId);
      return true;
    }
    console.warn("[WebPush] Failed or temporary error storing push subscription on server.");
    return true; // Browser subscription is active; will re-sync on next check
  } catch (err: any) {
    console.warn("[WebPush] Registration / Subscription handled gracefully:", err?.message || err);
    return false;
  }
}

export interface WebPushStatus {
  supported: boolean;
  isIOS: boolean;
  isStandalone: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
  endpoint: string | null;
}

export async function getWebPushStatus(): Promise<WebPushStatus> {
  if (typeof window === "undefined") {
    return {
      supported: false,
      isIOS: false,
      isStandalone: false,
      permission: "unsupported",
      subscribed: false,
      endpoint: null
    };
  }

  const ua = navigator.userAgent || "";
  const isIOS =
    /iphone|ipad|ipod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as any).standalone === true;

  const supported =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  if (!supported) {
    return {
      supported: false,
      isIOS,
      isStandalone,
      permission: "unsupported",
      subscribed: false,
      endpoint: null
    };
  }

  try {
    const registration = await waitForReadyRegistration();
    const sub = registration ? await registration.pushManager.getSubscription().catch(() => null) : null;
    const permission = Notification.permission;
    let optedOut = false;
    try {
      optedOut = localStorage.getItem(WEB_PUSH_OPT_IN_KEY) === "false";
    } catch {}

    return {
      supported: true,
      isIOS,
      isStandalone,
      permission,
      subscribed: permission === "granted" && Boolean(sub) && !optedOut,
      endpoint: sub?.endpoint || null
    };
  } catch {
    return {
      supported: true,
      isIOS,
      isStandalone,
      permission: Notification.permission,
      subscribed: false,
      endpoint: null
    };
  }
}

/**
 * Silently synchronizes an existing valid browser PushSubscription with the
 * authenticated backend (upsert on endpoint; creates zero duplicates).
 * Never unsubscribes on temporary network failure.
 */
export async function syncExistingWebPushSubscription(userId?: string): Promise<boolean> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return false;
  }
  if (!userId || Notification.permission !== "granted") return false;
  try {
    if (localStorage.getItem(WEB_PUSH_OPT_IN_KEY) === "false") return false;
  } catch {}

  try {
    const registration = await waitForReadyRegistration();
    const sub = registration ? await registration.pushManager.getSubscription().catch(() => null) : null;
    if (!sub) return false;

    const res = await authFetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        subscription: sub.toJSON()
      })
    }).catch(() => null);

    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

/**
 * Explicit user-initiated unsubscribe. Removes the subscription from both
 * the browser PushManager and the backend database.
 */
export async function unsubscribeWebPush(): Promise<boolean> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return false;

  try {
    try {
      localStorage.setItem(WEB_PUSH_OPT_IN_KEY, "false");
    } catch {}

    const registration = await waitForReadyRegistration();
    const sub = await registration?.pushManager?.getSubscription().catch(() => null);
    const endpoint = sub?.endpoint;

    if (sub) {
      await sub.unsubscribe().catch(() => false);
    }

    if (endpoint) {
      await authFetch("/api/push/subscribe", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint })
      }).catch(() => null);
    }

    return true;
  } catch (err) {
    console.warn("[WebPush] Unsubscribe error:", err);
    return false;
  }
}

/**
 * Called on logout to detach the current device's push endpoint from the
 * logged-out user on the backend without revoking OS browser permissions.
 */
export async function detachPushSubscriptionOnLogout(token?: string | null): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const sub = await registration?.pushManager?.getSubscription().catch(() => null);
    if (!sub?.endpoint) return;

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers,
      credentials: "include",
      keepalive: true,
      body: JSON.stringify({ endpoint: sub.endpoint })
    }).catch(() => {});
  } catch {}
}
