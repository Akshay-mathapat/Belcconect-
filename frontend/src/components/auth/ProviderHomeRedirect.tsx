"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/useAuthStore";
import { AuthRequiredDialog } from "@/components/auth/AuthRequiredDialog";

const LOGIN_PROMPT_SESSION_KEY = "belconnect_login_prompt_dismissed_v1";

/**
 * 1. Redirects an authenticated service provider from `/` to `/provider`.
 * 2. Shows the login popup once per session when an unauthenticated user opens `/`.
 */
export function ProviderHomeRedirect() {
  const router = useRouter();
  const { currentUser, sessionChecked, checkSession } = useAuthStore();
  const [isHydrated, setIsHydrated] = useState(false);
  const [showLoginPrompt, setShowLoginPrompt] = useState(false);

  useEffect(() => {
    setIsHydrated(useAuthStore.persist.hasHydrated());
    const unsub = useAuthStore.persist.onFinishHydration(() => setIsHydrated(true));
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!sessionChecked) {
      checkSession().catch(() => {});
    }
  }, [sessionChecked, checkSession]);

  useEffect(() => {
    if (!isHydrated || !sessionChecked) return;
    if (currentUser?.role === "provider") {
      router.replace("/provider");
      return;
    }
    if (!currentUser && typeof window !== "undefined") {
      try {
        if (!window.sessionStorage.getItem(LOGIN_PROMPT_SESSION_KEY)) {
          setShowLoginPrompt(true);
        }
      } catch {
        setShowLoginPrompt(true);
      }
    }
  }, [isHydrated, sessionChecked, currentUser, router]);

  const handleClose = () => {
    setShowLoginPrompt(false);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(LOGIN_PROMPT_SESSION_KEY, "1");
      } catch {}
    }
  };

  return (
    <AuthRequiredDialog
      isOpen={showLoginPrompt}
      onClose={handleClose}
      title="Welcome to BelConnect"
      description="Sign in or create an account to book local services or manage your provider dashboard."
      returnTo="/"
    />
  );
}
