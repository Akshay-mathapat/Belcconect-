"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/useAuthStore";

const GUEST_MODE_KEY = "belconnect_guest_mode_v1";

/**
 * 1. Redirects an authenticated service provider from `/` to `/provider`
 *    so reopening the app opens the provider dashboard directly.
 * 2. Redirects an unauthenticated user on initial open from `/` to `/auth?mode=signup`
 *    so they land directly on the signup screen.
 */
export function ProviderHomeRedirect() {
  const router = useRouter();
  const { currentUser, sessionChecked, checkSession } = useAuthStore();
  const [isHydrated, setIsHydrated] = useState(false);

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
        const isGuest =
          window.location.search.includes("guest=1") ||
          window.sessionStorage.getItem(GUEST_MODE_KEY) === "1" ||
          window.sessionStorage.getItem("belconnect_login_prompt_dismissed_v1") === "1";

        if (!isGuest) {
          router.replace("/auth?mode=signup");
        }
      } catch {
        router.replace("/auth?mode=signup");
      }
    }
  }, [isHydrated, sessionChecked, currentUser, router]);

  return null;
}

