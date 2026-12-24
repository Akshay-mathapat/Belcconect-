"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function ProviderRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/provider");
  }, [router]);
  return null;
}
