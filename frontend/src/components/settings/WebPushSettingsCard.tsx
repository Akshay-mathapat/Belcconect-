"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Bell, BellOff, CheckCircle2, AlertCircle, Smartphone, Loader2 } from "lucide-react";
import { useAuthStore } from "@/store/useAuthStore";
import {
  getWebPushStatus,
  registerAndSubscribeUser,
  syncExistingWebPushSubscription,
  unsubscribeWebPush,
  type WebPushStatus
} from "@/lib/registerSW";

export default function WebPushSettingsCard() {
  const { currentUser } = useAuthStore();
  const [isNative, setIsNative] = useState(true);
  const [status, setStatus] = useState<WebPushStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const syncedUserRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const s = await getWebPushStatus();
      setStatus(s);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const native =
      Capacitor.isNativePlatform() ||
      Boolean((window as any).Capacitor?.isNativePlatform?.());
    setIsNative(native);
    if (native) {
      setChecking(false);
      return;
    }

    refresh();

    const onFocus = () => refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  // Silently sync existing granted subscription with the authenticated backend
  // without creating duplicates or unsubscribing on temporary network errors.
  useEffect(() => {
    if (isNative || !currentUser?.id || !status?.subscribed || status.permission !== "granted") {
      return;
    }
    if (syncedUserRef.current === currentUser.id) return;
    syncedUserRef.current = currentUser.id;
    syncExistingWebPushSubscription(currentUser.id).catch(() => {});
  }, [isNative, currentUser?.id, status?.subscribed, status?.permission]);

  if (isNative) return null;

  if (checking && !status) {
    return (
      <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-sm flex items-center gap-3 text-xs text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
        <span>Checking notification status...</span>
      </div>
    );
  }

  if (!status) return null;

  const needsIOSHomeScreen = status.isIOS && !status.isStandalone;

  const handleEnable = async () => {
    if (!currentUser?.id) {
      setFeedback("Please sign in first to enable call notifications.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const ok = await registerAndSubscribeUser(currentUser.id);
      await refresh();
      if (ok) {
        syncedUserRef.current = currentUser.id;
        setFeedback("Notifications enabled for this device.");
      } else if (typeof Notification !== "undefined" && Notification.permission === "denied") {
        setFeedback("Notifications are blocked in your browser or iOS Settings. Please allow Notifications and tap again.");
      } else {
        setFeedback("Could not enable push notifications right now. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await unsubscribeWebPush();
      syncedUserRef.current = null;
      await refresh();
      setFeedback("Notifications disabled for this device.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-600/10 border border-blue-600/20 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-foreground">Call &amp; Booking Push Notifications</h3>
              {checking ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold border border-border">
                  <Loader2 className="w-3 h-3 animate-spin" /> Checking...
                </span>
              ) : status.subscribed && status.permission === "granted" ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold border border-emerald-500/25">
                  <CheckCircle2 className="w-3 h-3" /> Enabled
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] font-bold border border-border">
                  Disabled
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Receive incoming BelConnect call and booking alerts on your iPhone Home Screen app or desktop browser.
            </p>
          </div>
        </div>

        {!needsIOSHomeScreen && status.supported && (
          status.subscribed && status.permission === "granted" ? (
            <button
              type="button"
              onClick={handleDisable}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs font-bold text-foreground transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellOff className="w-3.5 h-3.5" />}
              <span>Disable Notifications</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleEnable}
              disabled={busy || status.permission === "denied"}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
              <span>Enable Notifications</span>
            </button>
          )
        )}
      </div>

      {needsIOSHomeScreen && (
        <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-foreground flex items-start gap-2.5">
          <Smartphone className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Add to Home Screen required on iPhone</p>
            <p className="text-[11px] text-muted-foreground">
              On iOS, open BelConnect in Safari → tap <strong>Share</strong> → <strong>Add to Home Screen</strong> → <strong>Add</strong>, then open BelConnect from its Home Screen icon to enable notifications.
            </p>
          </div>
        </div>
      )}

      {!status.supported && !needsIOSHomeScreen && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Web Push notifications are not supported in this browser.</span>
        </p>
      )}

      {status.permission === "denied" && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            Notifications are currently blocked by your device or browser. To re-enable: on iPhone go to{" "}
            <strong>Settings → Notifications → BelConnect</strong> (or <strong>Safari / Site Settings</strong> on desktop) and allow Notifications, then return here.
          </span>
        </div>
      )}

      {feedback && (
        <p className="text-[11px] font-medium text-foreground">{feedback}</p>
      )}
    </div>
  );
}
