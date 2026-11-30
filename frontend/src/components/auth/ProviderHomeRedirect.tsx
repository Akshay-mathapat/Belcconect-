"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/useAuthStore";

/**
 * Redirects an authenticated service provider from `/` to `/provider`
 * so reopening the app or visiting root opens the provider dashboard directly
 * until the provider explicitly signs out.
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
    }
  }, [isHydrated, sessionChecked, currentUser, router]);

  return null;
}
