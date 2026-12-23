"use client";

import { useAnalyticsConsent } from "./AnalyticsConsentContext";
import { isClarityConfigEnabled } from "@/lib/clarity";

export default function AnalyticsConsentControls() {
  const { consent, hasLoadedConsent, acceptConsent, withdrawConsent } = useAnalyticsConsent();

  if (!hasLoadedConsent) {
    return null;
  }

  const configEnabled = isClarityConfigEnabled();

  return (
    <div className="mt-3 p-4 rounded-xl bg-muted/40 border border-border text-xs space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="font-semibold text-foreground">
          Analytics Preference:{" "}
          <span className={consent === "granted" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>
            {!configEnabled
              ? "Disabled by environment"
              : consent === "granted"
              ? "Accepted (Public Pages Only)"
              : consent === "denied"
              ? "Declined / Withdrawn"
              : "Not yet selected"}
          </span>
        </span>
      </div>
      {configEnabled && (
        <div className="flex items-center gap-2 flex-wrap">
          {consent !== "granted" ? (
            <button
              type="button"
              onClick={acceptConsent}
              className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
            >
              Accept Analytics
            </button>
          ) : (
            <button
              type="button"
              onClick={withdrawConsent}
              className="px-3 py-1.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400 font-semibold hover:bg-red-500/20 transition-colors cursor-pointer"
            >
              Withdraw Analytics Consent
            </button>
          )}
        </div>
      )}
    </div>
  );
}
