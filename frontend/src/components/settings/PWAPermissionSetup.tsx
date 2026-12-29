"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  MapPin,
  Mic,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  XCircle,
  Loader2,
  SlidersHorizontal,
  X
} from "lucide-react";
import { useAuthStore } from "@/store/useAuthStore";
import {
  detectRuntimeContext,
  getAllPWAPermissionStatuses,
  getBlockedInstructions,
  hasDismissedFirstRunSetup,
  markFirstRunSetup,
  requestPWAPermission,
  syncNotificationsIfGranted,
  type PWAPermissionKey,
  type PWAPermissionStatus,
  type RuntimePWAContext
} from "@/lib/pwaPermissions";

interface PWAPermissionSetupProps {
  mode: "first-launch" | "settings";
}

interface PermissionMeta {
  key: PWAPermissionKey;
  title: string;
  purpose: string;
  icon: typeof Bell;
  enableLabel: string;
}

const PERMISSION_ITEMS: PermissionMeta[] = [
  {
    key: "notifications",
    title: "Notifications",
    purpose: "Incoming-call alerts and live booking updates.",
    icon: Bell,
    enableLabel: "Enable"
  },
  {
    key: "location",
    title: "Location",
    purpose: "Current location, nearby service discovery, and booking address.",
    icon: MapPin,
    enableLabel: "Enable"
  },
  {
    key: "microphone",
    title: "Microphone",
    purpose: "Voice calls and audio communication.",
    icon: Mic,
    enableLabel: "Enable"
  },
  {
    key: "files",
    title: "Photos & Files",
    purpose: "Profile photo and resume uploads using your device picker.",
    icon: FolderOpen,
    enableLabel: "Verify"
  }
];

function StatusBadge({ status }: { status: PWAPermissionStatus }) {
  switch (status) {
    case "enabled":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <CheckCircle2 className="w-3 h-3" />
          Enabled
        </span>
      );
    case "blocked":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
          <XCircle className="w-3 h-3" />
          Blocked
        </span>
      );
    case "unsupported":
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-muted text-muted-foreground border border-border">
          Unsupported
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
          <AlertCircle className="w-3 h-3" />
          Not enabled
        </span>
      );
  }
}

export default function PWAPermissionSetup({ mode }: PWAPermissionSetupProps) {
  const { currentUser } = useAuthStore();
  const [ctx, setCtx] = useState<RuntimePWAContext>({
    isNativeCapacitor: true,
    isStandalonePWA: false,
    isIOS: false
  });
  const [statuses, setStatuses] = useState<Record<PWAPermissionKey, PWAPermissionStatus> | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [expandedStep, setExpandedStep] = useState(false);
  const [busyKey, setBusyKey] = useState<PWAPermissionKey | null>(null);
  const [feedbackByKey, setFeedbackByKey] = useState<Partial<Record<PWAPermissionKey, string>>>({});
  const syncedUserRef = useRef<string | null>(null);

  const refreshStatuses = useCallback(async () => {
    const runtime = detectRuntimeContext();
    setCtx(runtime);
    if (runtime.isNativeCapacitor) return;

    const next = await getAllPWAPermissionStatuses();
    setStatuses(next);
  }, []);

  useEffect(() => {
    const runtime = detectRuntimeContext();
    setCtx(runtime);
    if (runtime.isNativeCapacitor) return;

    void refreshStatuses();

    if (mode === "first-launch" && runtime.isStandalonePWA && !hasDismissedFirstRunSetup()) {
      setModalOpen(true);
    }

    const onFocus = () => void refreshStatuses();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshStatuses();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mode, refreshStatuses]);

  // Keep valid push subscription synced with the active authenticated account
  useEffect(() => {
    if (ctx.isNativeCapacitor || !currentUser?.id || statuses?.notifications !== "enabled") {
      return;
    }
    if (syncedUserRef.current === currentUser.id) return;
    syncedUserRef.current = currentUser.id;
    void syncNotificationsIfGranted(currentUser.id);
  }, [ctx.isNativeCapacitor, currentUser?.id, statuses?.notifications]);

  if (ctx.isNativeCapacitor || !statuses) return null;

  const handleEnable = async (key: PWAPermissionKey) => {
    setBusyKey(key);
    setFeedbackByKey((prev) => ({ ...prev, [key]: undefined }));
    try {
      const result = await requestPWAPermission(key, currentUser?.id);
      setStatuses((prev) => (prev ? { ...prev, [key]: result.status } : prev));
      if (result.message) {
        setFeedbackByKey((prev) => ({ ...prev, [key]: result.message }));
      }
      await refreshStatuses();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSkip = () => {
    markFirstRunSetup("skipped");
    setModalOpen(false);
    setExpandedStep(false);
  };

  const handleContinue = () => {
    markFirstRunSetup("completed");
    setModalOpen(false);
    setExpandedStep(false);
  };

  const renderPermissionRows = (includeNotifications: boolean) => {
    const items = includeNotifications
      ? PERMISSION_ITEMS
      : PERMISSION_ITEMS.filter((item) => item.key !== "notifications");

    return (
      <div className="space-y-2.5">
        {items.map((item) => {
          const Icon = item.icon;
          const status = statuses[item.key];
          const isBusy = busyKey === item.key;
          const msg = feedbackByKey[item.key];

          return (
            <div
              key={item.key}
              className="rounded-xl border border-border bg-background/70 p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-foreground">{item.title}</span>
                      <StatusBadge status={status} />
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{item.purpose}</p>
                  </div>
                </div>

                {status === "not_enabled" && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleEnable(item.key)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-[11px] font-bold shrink-0 cursor-pointer flex items-center gap-1"
                  >
                    {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                    {item.enableLabel}
                  </button>
                )}
              </div>

              {status === "blocked" && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-500/10 rounded-lg px-2.5 py-1.5">
                  {getBlockedInstructions(item.key, ctx.isIOS)}
                </p>
              )}

              {msg && status !== "blocked" && (
                <p className="text-[11px] text-muted-foreground bg-muted/60 rounded-lg px-2.5 py-1.5">
                  {msg}
                </p>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderModal = () => {
    if (!modalOpen) return null;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pwa-perm-setup-title"
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      >
        <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-border bg-card text-card-foreground shadow-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 id="pwa-perm-setup-title" className="text-base font-extrabold text-foreground">
                  Set Up BelConnect Permissions
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Enable notifications, location, and microphone so call alerts, nearby services, and voice calls work smoothly.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSkip}
              aria-label="Close permission setup"
              className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {ctx.isIOS && (
            <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 px-3 py-2 text-[11px] text-muted-foreground">
              On iPhone, each permission is requested only when you tap Enable or use that feature. Incoming calls open with a tap-to-join notification.
            </div>
          )}

          {!expandedStep ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                <div className="rounded-xl bg-muted/50 p-2.5">
                  <span className="font-bold text-foreground block">Notifications</span>
                  Incoming calls &amp; booking updates
                </div>
                <div className="rounded-xl bg-muted/50 p-2.5">
                  <span className="font-bold text-foreground block">Location</span>
                  Nearby pros &amp; address selection
                </div>
                <div className="rounded-xl bg-muted/50 p-2.5">
                  <span className="font-bold text-foreground block">Microphone</span>
                  In-app voice calls
                </div>
                <div className="rounded-xl bg-muted/50 p-2.5">
                  <span className="font-bold text-foreground block">Photos &amp; Files</span>
                  Profile &amp; resume uploads
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setExpandedStep(true)}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  Set Up Permissions
                </button>
                <button
                  type="button"
                  onClick={handleSkip}
                  className="px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-semibold cursor-pointer"
                >
                  Skip for Now
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {renderPermissionRows(true)}

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleContinue}
                  className="flex-1 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  Continue to BelConnect
                </button>
                <button
                  type="button"
                  onClick={handleSkip}
                  className="px-4 py-2.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-semibold cursor-pointer"
                >
                  Skip for Now
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  if (mode === "first-launch") {
    return renderModal();
  }

  return (
    <>
      <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-foreground">App Permissions &amp; Readiness</h4>
              <p className="text-xs text-muted-foreground mt-0.5">
                Check or enable Location, Microphone, and Photos &amp; Files for BelConnect.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setExpandedStep(true);
              setModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-muted text-xs font-bold text-foreground cursor-pointer shrink-0"
          >
            Set Up Permissions
          </button>
        </div>

        {renderPermissionRows(false)}
      </div>

      {renderModal()}
    </>
  );
}
