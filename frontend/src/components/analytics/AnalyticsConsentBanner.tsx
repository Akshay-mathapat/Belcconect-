"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { useAnalyticsConsent } from "./AnalyticsConsentContext";
import { isApprovedClarityRoute, isClarityConfigEnabled } from "@/lib/clarity";

export default function AnalyticsConsentBanner() {
  const pathname = usePathname();
  const { consent, hasLoadedConsent, acceptConsent, declineConsent } = useAnalyticsConsent();

  if (!isClarityConfigEnabled()) return null;
  if (!hasLoadedConsent || consent !== null) return null;
  if (!isApprovedClarityRoute(pathname)) return null;

  return (
    <div
      role="dialog"
      aria-label="Analytics consent"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-md z-[60] rounded-2xl border border-border bg-card/95 backdrop-blur-md p-4 shadow-2xl"
    >
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0 mt-0.5">
          <ShieldCheck className="w-4 h-4" />
        </div>
        <div className="space-y-2.5 text-xs">
          <p className="font-semibold text-foreground">Help us improve BelConnect</p>
          <p className="text-muted-foreground leading-relaxed">
            With your permission, we use Microsoft Clarity on public pages to understand navigation and fix usability issues. Sensitive pages, passwords, OTPs, addresses, and bookings are never recorded.{" "}
            <Link href="/privacy" className="text-primary underline font-medium">
              Privacy Policy
            </Link>
          </p>
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={acceptConsent}
              className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={declineConsent}
              className="px-3.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-foreground font-semibold transition-colors cursor-pointer"
            >
              Decline
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
