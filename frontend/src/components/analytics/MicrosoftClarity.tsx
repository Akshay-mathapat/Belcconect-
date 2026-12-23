"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAnalyticsConsent } from "./AnalyticsConsentContext";
import {
  getClarityProjectId,
  isApprovedClarityRoute,
  isClarityConfigEnabled,
  stopClaritySession,
} from "@/lib/clarity";

const CLARITY_SCRIPT_ID = "belconnect-clarity-script";

export default function MicrosoftClarity() {
  const pathname = usePathname();
  const { consent, hasLoadedConsent } = useAnalyticsConsent();

  const configEnabled = isClarityConfigEnabled();
  const projectId = getClarityProjectId();
  const isApprovedRoute = isApprovedClarityRoute(pathname);
  const shouldTrack = configEnabled && hasLoadedConsent && consent === "granted" && isApprovedRoute;

  // Enforce strict isolation: if Clarity was initialized in this window and the user
  // navigates to an excluded/sensitive route or withdraws consent, stop Clarity and
  // reload into a clean window where clarity.js is never loaded.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!hasLoadedConsent) return;

    if (window.__belconnectClarityInitialized && (!isApprovedRoute || consent !== "granted" || !configEnabled)) {
      stopClaritySession();
      if (window.location.pathname === pathname) {
        window.location.replace(window.location.href);
        return;
      }
      // Wait briefly for Next.js history.pushState to commit the full URL (including query params)
      const timer = window.setTimeout(() => {
        if (!isApprovedClarityRoute(window.location.pathname)) {
          window.location.replace(window.location.href);
        }
      }, 150);
      return () => window.clearTimeout(timer);
    }
  }, [configEnabled, consent, hasLoadedConsent, isApprovedRoute, pathname]);

  // Intercept client-side clicks, programmatic history navigation, and browser
  // back/forward transitions to excluded/sensitive routes while Clarity is active
  // so sensitive DOM never renders inside a Clarity-observed window.
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined" || !shouldTrack) return;

    const redirectCleanlyIfExcluded = (rawUrl: string | URL | null | undefined): boolean => {
      if (!rawUrl) return false;
      try {
        const destUrl = new URL(String(rawUrl), window.location.origin);
        if (destUrl.origin !== window.location.origin) return false;
        if (!isApprovedClarityRoute(destUrl.pathname)) {
          stopClaritySession();
          window.location.assign(destUrl.href);
          return true;
        }
      } catch {
        // Ignore malformed URLs
      }
      return false;
    };

    const handleDocumentClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;

      if (redirectCleanlyIfExcluded(anchor.href)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const origPushState = window.history.pushState.bind(window.history);
    const origReplaceState = window.history.replaceState.bind(window.history);

    window.history.pushState = function (data: any, unused: string, url?: string | URL | null) {
      if (redirectCleanlyIfExcluded(url)) return;
      return origPushState(data, unused, url);
    };

    window.history.replaceState = function (data: any, unused: string, url?: string | URL | null) {
      if (redirectCleanlyIfExcluded(url)) return;
      return origReplaceState(data, unused, url);
    };

    const handlePopState = () => {
      if (!isApprovedClarityRoute(window.location.pathname)) {
        stopClaritySession();
        window.location.replace(window.location.href);
      }
    };

    document.addEventListener("click", handleDocumentClick, true);
    window.addEventListener("popstate", handlePopState);
    return () => {
      document.removeEventListener("click", handleDocumentClick, true);
      window.removeEventListener("popstate", handlePopState);
      window.history.pushState = origPushState;
      window.history.replaceState = origReplaceState;
    };
  }, [shouldTrack]);

  // Initialize Microsoft Clarity once on approved public routes after explicit consent.
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    if (!shouldTrack || !projectId) return;

    if (window.__belconnectClarityInitialized || document.getElementById(CLARITY_SCRIPT_ID)) {
      try {
        window.clarity?.("consent", true);
      } catch {
        // Ignore
      }
      return;
    }

    window.__belconnectClarityInitialized = true;

    const c = window as unknown as Record<string, any>;
    c.clarity =
      c.clarity ||
      function (...args: unknown[]) {
        (c.clarity.q = c.clarity.q || []).push(args);
      };

    const script = document.createElement("script");
    script.id = CLARITY_SCRIPT_ID;
    script.async = true;
    script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}`;
    script.setAttribute("data-clarity-project", projectId);

    const firstScript = document.getElementsByTagName("script")[0];
    if (firstScript?.parentNode) {
      firstScript.parentNode.insertBefore(script, firstScript);
    } else {
      document.head.appendChild(script);
    }

    try {
      window.clarity?.("consent", true);
    } catch {
      // Ignore
    }
  }, [projectId, shouldTrack]);

  return null;
}
