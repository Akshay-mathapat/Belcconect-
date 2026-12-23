"use client";

import { authFetch, getClientToken, triggerAuthExpired } from "@/lib/authFetch";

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

/**
 * Registers the Service Worker, requests notification permission,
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
    // 1. Register Service Worker gracefully
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
      console.warn("[WebPush] Service worker registration failed:", err);
      return null;
    });

    if (!registration) return false;
    await navigator.serviceWorker.ready;

    // 2. Request Notification Permission
    const permission = await Notification.requestPermission().catch(() => "default");
    if (permission !== "granted") {
      console.warn("[WebPush] Notification permission not granted by user.");
      return false;
    }

    // 3. Get existing subscription or subscribe
    let subscription = await registration.pushManager.getSubscription().catch(() => null);

    if (!subscription) {
      try {
        const convertedVapidKey = urlBase64ToUint8Array(vapidPublicKey);
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey as unknown as BufferSource
        });
      } catch (subError: any) {
        // Gracefully handle browser push service errors (e.g. FCM unreachable, offline mode, AbortError)
        console.warn("[WebPush] Push service registration skipped/unavailable:", subError?.message || subError);
        return false;
      }
    }

    if (!subscription) return false;

    // 4. Verify authenticated token exists before sending
    const token = getClientToken();
    if (!token && !userId) {
      console.warn("[WebPush] No authenticated token available. Skipping push subscription registration.");
      return false;
    }

    // Send subscription to backend API using central authFetch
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
    } else {
      console.warn("[WebPush] Failed or rejected storing push subscription on server (push is optional).");
      return false;
    }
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
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    const sub = await registration.pushManager.getSubscription();
    return {
      supported: true,
      isIOS,
      isStandalone,
      permission: Notification.permission,
      subscribed: Boolean(sub),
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

export async function unsubscribeWebPush(): Promise<boolean> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return false;

  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const sub = await registration?.pushManager?.getSubscription();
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
