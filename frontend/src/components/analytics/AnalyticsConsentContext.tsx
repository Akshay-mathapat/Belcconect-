"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  CLARITY_CONSENT_STORAGE_KEY,
  type AnalyticsConsentStatus,
  stopClaritySession,
} from "@/lib/clarity";

interface AnalyticsConsentContextValue {
  consent: AnalyticsConsentStatus;
  hasLoadedConsent: boolean;
  acceptConsent: () => void;
  declineConsent: () => void;
  withdrawConsent: () => void;
}

const AnalyticsConsentContext = createContext<AnalyticsConsentContextValue>({
  consent: null,
  hasLoadedConsent: false,
  acceptConsent: () => {},
  declineConsent: () => {},
  withdrawConsent: () => {},
});

export function AnalyticsConsentProvider({ children }: { children: React.ReactNode }) {
  const [consent, setConsent] = useState<AnalyticsConsentStatus>(null);
  const [hasLoadedConsent, setHasLoadedConsent] = useState(false);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(CLARITY_CONSENT_STORAGE_KEY);
      if (stored === "granted" || stored === "denied") {
        setConsent(stored);
      }
    } catch {
      // Ignore storage access errors
    } finally {
      setHasLoadedConsent(true);
    }
  }, []);

  const acceptConsent = useCallback(() => {
    try {
      window.localStorage.setItem(CLARITY_CONSENT_STORAGE_KEY, "granted");
    } catch {
      // Ignore storage errors
    }
    setConsent("granted");
  }, []);

  const declineConsent = useCallback(() => {
    try {
      window.localStorage.setItem(CLARITY_CONSENT_STORAGE_KEY, "denied");
    } catch {
      // Ignore storage errors
    }
    const wasInitialized = typeof window !== "undefined" && Boolean(window.__belconnectClarityInitialized);
    stopClaritySession();
    setConsent("denied");
    if (wasInitialized && typeof window !== "undefined") {
      window.location.reload();
    }
  }, []);

  const withdrawConsent = useCallback(() => {
    declineConsent();
  }, [declineConsent]);

  return (
    <AnalyticsConsentContext.Provider
      value={{
        consent,
        hasLoadedConsent,
        acceptConsent,
        declineConsent,
        withdrawConsent,
      }}
    >
      {children}
    </AnalyticsConsentContext.Provider>
  );
}

export function useAnalyticsConsent() {
  return useContext(AnalyticsConsentContext);
}
