"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";

export interface PendingCallAction {
  action: "accept" | "incoming" | null;
  callId: string | null;
  bookingId: string | null;
}

export interface PermissionHealth {
  locationGranted: boolean;
  gpsEnabled: boolean;
  backgroundLocationGranted: boolean;
  microphoneGranted: boolean;
  notificationsGranted: boolean;
  fullScreenIntentGranted: boolean;
  requiresFullScreenSetting: boolean;
  batteryUnrestricted: boolean;
  manufacturer: string;
  brand: string;
  sdkInt: number;
}

export type PermissionSettingType =
  | "location"
  | "location_source"
  | "background_location"
  | "microphone"
  | "notifications"
  | "full_screen_intent"
  | "battery"
  | "autostart"
  | "app_info";

interface BelConnectCallPluginInterface {
  getPendingCallAction(): Promise<PendingCallAction>;
  clearPendingCallAction(): Promise<{ cleared: boolean }>;
  dismissCallNotification(options: { callId: string }): Promise<{ dismissed: boolean }>;
  stopIncomingRingtone(): Promise<{ stopped: boolean }>;
  getDevicePushToken(): Promise<{ token: string | null }>;
  setAuthCredentials(options: { token: string; apiUrl?: string }): Promise<{ success: boolean }>;
  startActiveCallService(options: { callId: string; peerName?: string; serviceName?: string }): Promise<{ started: boolean }>;
  stopActiveCallService(): Promise<{ stopped: boolean }>;
  setSpeakerphone(options: { enabled: boolean }): Promise<{ enabled: boolean; success?: boolean }>;
  showIncomingCallNotification(options: {
    callId: string;
    callerName?: string;
    serviceName?: string;
    bookingId?: string;
  }): Promise<{ shown: boolean }>;
  markCallPresented(options: { callId: string }): Promise<{ success: boolean }>;
  showMissedCallNotification(options: {
    callId: string;
    callerName?: string;
    serviceName?: string;
    bookingId?: string;
  }): Promise<{ shown: boolean }>;
  clearMissedCalls(options?: { callerName?: string }): Promise<{ cleared: boolean }>;
  getPermissionHealth(): Promise<PermissionHealth>;
  openPermissionSetting(options: { type: PermissionSettingType }): Promise<{ opened: boolean }>;
  addListener(eventName: "permissionGranted", listenerFunc: (data: { permission: string }) => void): Promise<any>;
}

const BelConnectCall = registerPlugin<BelConnectCallPluginInterface>("BelConnectCall");

export const nativeCallBridge = {
  isNative(): boolean {
    return Capacitor.isNativePlatform();
  },

  async startActiveCallService(options: { callId: string; peerName?: string; serviceName?: string }): Promise<void> {
    if (!this.isNative() || !options.callId) return;
    try {
      await BelConnectCall.startActiveCallService(options);
      console.log("[nativeCallBridge] Started active call foreground service for call:", options.callId);
    } catch (err) {
      console.warn("[nativeCallBridge] Error starting active call foreground service:", err);
    }
  },

  async stopActiveCallService(): Promise<void> {
    if (!this.isNative()) return;
    try {
      await BelConnectCall.stopActiveCallService();
      console.log("[nativeCallBridge] Stopped active call foreground service");
    } catch (err) {
      console.warn("[nativeCallBridge] Error stopping active call foreground service:", err);
    }
  },

  async setAuthCredentials(token: string, apiUrl?: string): Promise<void> {
    if (!this.isNative()) return;
    try {
      const url = apiUrl || (typeof window !== "undefined" ? window.location.origin : undefined);
      await BelConnectCall.setAuthCredentials({ token, apiUrl: url });
      console.log("[nativeCallBridge] Synced auth credentials to native background layer");
    } catch (err) {
      console.warn("[nativeCallBridge] Error syncing auth credentials:", err);
    }
  },

  async getPendingCallAction(): Promise<PendingCallAction> {
    if (!this.isNative()) {
      return { action: null, callId: null, bookingId: null };
    }
    try {
      return await BelConnectCall.getPendingCallAction();
    } catch (err) {
      console.warn("[nativeCallBridge] Error getting pending call action:", err);
      return { action: null, callId: null, bookingId: null };
    }
  },

  async clearPendingCallAction(): Promise<void> {
    if (!this.isNative()) return;
    try {
      await BelConnectCall.clearPendingCallAction();
    } catch (err) {
      console.warn("[nativeCallBridge] Error clearing pending call action:", err);
    }
  },

  async dismissNativeCall(callId: string): Promise<void> {
    if (!this.isNative() || !callId) return;
    try {
      await BelConnectCall.dismissCallNotification({ callId });
    } catch (err) {
      console.warn("[nativeCallBridge] Error dismissing native notification:", err);
    }
  },

  async stopIncomingRingtone(): Promise<void> {
    if (!this.isNative()) return;
    try {
      await BelConnectCall.stopIncomingRingtone();
      console.log("[nativeCallBridge] Stopped native ringtone");
    } catch (err) {
      console.warn("[nativeCallBridge] Error stopping native ringtone:", err);
    }
  },

  async showIncomingCallNotification(options: {
    callId: string;
    callerName?: string;
    serviceName?: string;
    bookingId?: string;
  }): Promise<void> {
    if (!this.isNative() || !options.callId) return;
    try {
      await BelConnectCall.showIncomingCallNotification(options);
      console.log("[nativeCallBridge] Displayed native incoming call heads-up notification for call:", options.callId);
    } catch (err) {
      console.warn("[nativeCallBridge] Error showing native incoming call notification:", err);
    }
  },

  async markCallPresented(callId: string): Promise<void> {
    if (!this.isNative() || !callId) return;
    try {
      await BelConnectCall.markCallPresented({ callId });
    } catch (err) {
      console.warn("[nativeCallBridge] Error marking call presented:", err);
    }
  },

  async showMissedCallNotification(options: {
    callId: string;
    callerName?: string;
    serviceName?: string;
    bookingId?: string;
  }): Promise<void> {
    if (!this.isNative() || !options.callId) return;
    try {
      await BelConnectCall.showMissedCallNotification(options);
      console.log("[nativeCallBridge] Displayed native missed call notification for call:", options.callId);
    } catch (err) {
      console.warn("[nativeCallBridge] Error showing missed call notification:", err);
    }
  },

  async clearMissedCalls(callerName?: string): Promise<void> {
    if (!this.isNative()) return;
    try {
      await BelConnectCall.clearMissedCalls(callerName ? { callerName } : undefined);
      console.log("[nativeCallBridge] Cleared native missed call notifications");
    } catch (err) {
      console.warn("[nativeCallBridge] Error clearing missed call notifications:", err);
    }
  },

  async getDevicePushToken(): Promise<string | null> {
    if (!this.isNative()) return null;
    try {
      const res = await BelConnectCall.getDevicePushToken();
      return res?.token || null;
    } catch (err) {
      console.warn("[nativeCallBridge] Error getting device push token:", err);
      return null;
    }
  },

  async syncNativeDeviceToken(userId: string): Promise<void> {
    if (!this.isNative() || !userId) return;
    try {
      const token =
        typeof window !== "undefined"
          ? localStorage.getItem("cityconnect_token") || localStorage.getItem("auth_token")
          : null;

      if (token) {
        await this.setAuthCredentials(token);
      }

      const res = await BelConnectCall.getDevicePushToken();
      if (res?.token) {
        const token =
          typeof window !== "undefined"
            ? localStorage.getItem("cityconnect_token") || localStorage.getItem("auth_token")
            : null;

       const response = await fetch("/api/device/register", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  },
  body: JSON.stringify({
    token: res.token,
    platform: "android"
  })
});

if (!response.ok) {
  const errorText = await response.text().catch(() => "");

  console.error(
    "[nativeCallBridge] Device token registration FAILED:",
    response.status,
    errorText
  );

  return;
}

console.log(
  "[nativeCallBridge] Native device token registered successfully"
);
      }
    } catch (err) {
      console.warn("[nativeCallBridge] Could not sync native device push token:", err);
    }
  },

  addPermissionListener(callback: (permission: string) => void): { remove: () => void } {
    if (!this.isNative()) return { remove: () => {} };
    let handle: any = null;
    BelConnectCall.addListener("permissionGranted", (data: { permission: string }) => {
      console.log("[nativeCallBridge] permissionGranted event received:", data?.permission);
      callback(data?.permission);
    }).then((h) => { handle = h; }).catch(() => {});
    return {
      remove: () => {
        if (handle && handle.remove) handle.remove();
      }
    };
  },

  async getPermissionHealth(): Promise<PermissionHealth | null> {
    if (!this.isNative()) return null;
    try {
      return await BelConnectCall.getPermissionHealth();
    } catch (err) {
      console.warn("[nativeCallBridge] getPermissionHealth failed:", err);
      return null;
    }
  },

  async openPermissionSetting(type: PermissionSettingType): Promise<boolean> {
    if (!this.isNative()) return false;
    try {
      const res = await BelConnectCall.openPermissionSetting({ type });
      return Boolean(res?.opened);
    } catch (err) {
      console.warn("[nativeCallBridge] openPermissionSetting failed:", err);
      return false;
    }
  },

  async setSpeakerphone(enabled: boolean): Promise<boolean> {
    if (!this.isNative()) return false;
    try {
      const res = await BelConnectCall.setSpeakerphone({ enabled });
      return res?.success !== false;
    } catch (err) {
      console.warn("[nativeCallBridge] setSpeakerphone failed:", err);
      return false;
    }
  }
};

