"use client";

import { Capacitor } from "@capacitor/core";
import { ProviderLocation } from "./providerLocationPlugin";

export interface LocationGateResult {
  allowed: boolean;
  reason?: "permission_denied" | "gps_disabled";
  permanentlyDenied?: boolean;
  message?: string;
}

/**
 * Ensures Location permission (and device GPS on Android) is enabled
 * before a customer books a service or a provider accepts a job.
 */
export async function ensureLocationBeforeAction(): Promise<LocationGateResult> {
  if (typeof window === "undefined") {
    return { allowed: true };
  }

  if (Capacitor.isNativePlatform() && ProviderLocation?.ensureLocationPermission) {
    try {
      const res = await ProviderLocation.ensureLocationPermission();
      if (!res?.granted) {
        return {
          allowed: false,
          reason: "permission_denied",
          permanentlyDenied: Boolean(res?.permanentlyDenied),
          message: res?.permanentlyDenied
            ? "Location permission is disabled. Please enable Location in App Settings to continue."
            : "Please allow Location permission before continuing."
        };
      }
      if (!res?.gpsEnabled) {
        return {
          allowed: false,
          reason: "gps_disabled",
          message: "Please turn on device Location / GPS in Settings to continue."
        };
      }
      return { allowed: true };
    } catch (err) {
      console.warn("[locationGate] Native location check failed:", err);
      return { allowed: true };
    }
  }

  // Web / browser fallback
  if (!navigator.geolocation) {
    return { allowed: true };
  }

  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: "geolocation" });
      if (status.state === "granted") {
        return { allowed: true };
      }
      if (status.state === "denied") {
        return {
          allowed: false,
          reason: "permission_denied",
          permanentlyDenied: true,
          message: "Location access is blocked in your browser. Please allow Location in site settings to continue."
        };
      }
    }
  } catch {
    // Ignore Permissions API errors and fall through to geolocation prompt
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve({ allowed: true }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            allowed: false,
            reason: "permission_denied",
            message: "Please allow Location permission to continue."
          });
        } else {
          // POSITION_UNAVAILABLE or TIMEOUT means permission was granted
          resolve({ allowed: true });
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  });
}

export async function openLocationSettings(reason?: "permission_denied" | "gps_disabled"): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !ProviderLocation?.openAppSettings) {
    return false;
  }
  try {
    const res = await ProviderLocation.openAppSettings({
      target: reason === "gps_disabled" ? "location_source" : "app_settings"
    });
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}
