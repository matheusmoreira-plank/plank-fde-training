"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Reruns the page on the server every few seconds while active, so a page
// that shows work in the background, such as the inbox's runs, follows it
// without a reload. It stops once nothing is under way.
export function AutoRefresh({
  active,
  seconds = 3,
}: {
  active: boolean;
  seconds?: number;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), seconds * 1_000);
    return () => clearInterval(timer);
  }, [active, seconds, router]);
  return null;
}
