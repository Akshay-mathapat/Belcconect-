"use client";

import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  CheckCircle2,
  AlertTriangle,
  MapPin,
  Mic,
  Bell,
  BatteryCharging,
  Smartphone,
  ShieldCheck,
  RefreshCw,
  ExternalLink
} from "lucide-react";
import {
  nativeCallBridge,
  type PermissionHealth,
  type PermissionSettingType
} from "@/lib/nativeCallBridge";

interface PermissionSetupChecklistProps {
  role: "customer" | "provider";
}

function getAutostartHint(manufacturer: string, brand: string): string {
  const m = `${manufacturer} ${brand}`.toLowerCase();
  if (m.includes("xiaomi") || m.includes("redmi") || m.includes("poco")) {
    return "MIUI / HyperOS: Enable Autostart (or Background autostart) & Show on Lock screen.";
  }
  if (m.includes("samsung")) {
    return "One UI: Add BelConnect to 'Never auto sleeping apps' under Battery settings.";
  }
  if (m.includes("vivo") || m.includes("iqoo")) {
    return "Funtouch OS: Enable Autostart & Allow high background power consumption.";
  }
  if (m.includes("oppo") || m.includes("realme") || m.includes("oneplus")) {
    return "ColorOS / OxygenOS: Enable Allow background activity & Allow auto-launch.";
  }
  return "Ensure background activity / autostart is allowed so calls ring when closed.";
}

export default function PermissionSetupChecklist({ role }: PermissionSetupChecklistProps) {
  const [isNative, setIsNative] = useState(false);
  const [health, setHealth] = useState<PermissionHealth | null>(null);
  const [loading, setLoading] = useState(false);

  const refreshHealth = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    setLoading(true);
    try {
      const res = await nativeCallBridge.getPermissionHealth();
      if (res) setHealth(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const native = Capacitor.isNativePlatform();
    setIsNative(native);
    if (!native) return;

    refreshHealth();

    const onFocus = () => refreshHealth();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refreshHealth();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshHealth]);

  if (!isNative || !health) return null;

  const openSetting = async (type: PermissionSettingType) => {
    await nativeCallBridge.openPermissionSetting(type);
  };

  const items: Array<{
    key: string;
    label: string;
    desc: string;
    ok: boolean;
    settingType: PermissionSettingType;
    icon: React.ReactNode;
    isAdvisory?: boolean;
  }> = [
    {
      key: "location",
      label: "Location & GPS",
      desc: !health.locationGranted
        ? "Allow Location permission to book or accept jobs."
        : !health.gpsEnabled
        ? "Turn on device GPS / Location Services."
        : "Location permission and GPS are active.",
      ok: health.locationGranted && health.gpsEnabled,
      settingType: health.locationGranted && !health.gpsEnabled ? "location_source" : "location",
      icon: <MapPin className="w-4 h-4 text-blue-500" />
    },
    ...(role === "provider"
      ? [
          {
            key: "background_location",
            label: "Background Location",
            desc: health.backgroundLocationGranted
              ? "Live job tracking works even when screen is off."
              : "Set Location to 'Allow all the time' for live job tracking.",
            ok: health.backgroundLocationGranted,
            settingType: "background_location" as PermissionSettingType,
            icon: <MapPin className="w-4 h-4 text-indigo-500" />
          }
        ]
      : []),
    {
      key: "microphone",
      label: "Microphone",
      desc: health.microphoneGranted
        ? "In-app voice calls are ready."
        : "Required for in-app voice calls with customers/providers.",
      ok: health.microphoneGranted,
      settingType: "microphone",
      icon: <Mic className="w-4 h-4 text-emerald-500" />
    },
    {
      key: "notifications",
      label: "Notifications & Ringtone",
      desc: health.notificationsGranted
        ? "Incoming call & booking alerts are enabled."
        : "Enable Notifications so incoming calls and bookings ring.",
      ok: health.notificationsGranted,
      settingType: "notifications",
      icon: <Bell className="w-4 h-4 text-amber-500" />
    },
    ...(health.requiresFullScreenSetting
      ? [
          {
            key: "full_screen_intent",
            label: "Full-Screen Call Alerts",
            desc: health.fullScreenIntentGranted
              ? "Incoming calls can appear on your lock screen."
              : "Allow full-screen notifications so calls pop up on lock screen.",
            ok: health.fullScreenIntentGranted,
            settingType: "full_screen_intent" as PermissionSettingType,
            icon: <Smartphone className="w-4 h-4 text-purple-500" />
          }
        ]
      : []),
    {
      key: "battery",
      label: "Unrestricted Battery",
      desc: health.batteryUnrestricted
        ? "App can wake up for calls even when closed."
        : "Set Battery to 'Unrestricted' so calls ring when app is closed.",
      ok: health.batteryUnrestricted,
      settingType: "battery",
      icon: <BatteryCharging className="w-4 h-4 text-teal-500" />
    },
    {
      key: "autostart",
      label: "Autostart / Background Run",
      desc: getAutostartHint(health.manufacturer, health.brand),
      ok: false,
      settingType: "autostart",
      icon: <ShieldCheck className="w-4 h-4 text-sky-500" />,
      isAdvisory: true
    }
  ];

  const missingCount = items.filter((item) => !item.isAdvisory && !item.ok).length;

  return (
    <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 space-y-4 shadow-sm">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-600/10 border border-blue-600/20 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-foreground">Call &amp; Permission Setup</h3>
              {missingCount === 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold border border-emerald-500/25">
                  <CheckCircle2 className="w-3 h-3" /> All Set
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-bold border border-amber-500/25">
                  <AlertTriangle className="w-3 h-3" /> {missingCount} Needed
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Verify these Android settings so bookings and closed-app calls work reliably.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={refreshHealth}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-muted/40 hover:bg-muted text-xs font-semibold text-foreground transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-muted/20">
        {items.map((item) => (
          <div
            key={item.key}
            className="flex items-center justify-between gap-3 p-3 sm:px-4"
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="mt-0.5 shrink-0">{item.icon}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-foreground">{item.label}</span>
                  {!item.isAdvisory && (
                    item.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    )
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">
                  {item.desc}
                </p>
              </div>
            </div>

            {(!item.ok || item.isAdvisory) && (
              <button
                type="button"
                onClick={() => openSetting(item.settingType)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold shrink-0 transition-colors cursor-pointer ${
                  item.isAdvisory
                    ? "border border-border bg-card hover:bg-muted text-foreground"
                    : "bg-blue-600 hover:bg-blue-700 text-white"
                }`}
              >
                <span>{item.isAdvisory ? "Open Setting" : "Enable"}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
