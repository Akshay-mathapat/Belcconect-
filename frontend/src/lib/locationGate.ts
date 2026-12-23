"use client";

import { Capacitor } from "@capacitor/core";
import { ProviderLocation } from "./providerLocationPlugin";

export interface LocationGateResult {
  allowed: boolean;
  reason?: "permission_denied" | "gps_disabled";
  permanentlyDenied?: boolean;
  message?: string;
}

export interface BrowserLocationResult {
  ok: boolean;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  errorType?: "unsupported" | "permission_denied" | "timeout" | "unavailable";
  message?: string;
}

/**
 * Ensures Location permission (and device GPS on native Android) is enabled
 * before a customer books a service or a provider accepts a job.
 * On web / iPhone PWA, never auto-prompts or blocks manual address entry;
 * explicit "Use Current Location" buttons call requestCurrentBrowserLocation().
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

  return { allowed: true };
}

/**
 * Requests current browser/iPhone PWA geolocation ONLY when explicitly tapped
 * by the user. Handles denied, timeout, unavailable GPS, and unsupported browsers.
 */
export async function requestCurrentBrowserLocation(): Promise<BrowserLocationResult> {
  if (typeof window === "undefined" || !("geolocation" in navigator)) {
    return {
      ok: false,
      errorType: "unsupported",
      message: "Geolocation is not supported in this browser. Please enter your address manually."
    };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          ok: true,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            ok: false,
            errorType: "permission_denied",
            message:
              "Location permission was denied. On iPhone, check Settings → Privacy & Security → Location Services → Safari Websites, or enter your address manually."
          });
        } else if (err.code === err.TIMEOUT) {
          resolve({
            ok: false,
            errorType: "timeout",
            message: "Location request timed out. Please try again or enter your address manually."
          });
        } else {
          resolve({
            ok: false,
            errorType: "unavailable",
            message: "Current GPS location is unavailable. Please pin your location on the map or enter your address manually."
          });
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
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
