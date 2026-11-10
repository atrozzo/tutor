"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** While `active`, re-fetch the page every few seconds (e.g. while files are being read). */
export function RefreshWhilePending({ active, intervalMs = 2000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs, router]);
  return null;
}
