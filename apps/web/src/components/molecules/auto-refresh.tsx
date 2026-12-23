"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

// Reruns the page on the server every few seconds while active, so a page
// that shows work in the background, such as the inbox's runs, follows it
// without a reload. Once the work is done it goes on for a few seconds
// more, since what follows the last change, such as a run's notice after
// its document is filed, can land a moment later.
export function AutoRefresh({
  active,
  seconds = 3,
  settle = 10,
}: {
  active: boolean;
  seconds?: number;
  settle?: number;
}) {
  const router = useRouter();
  const followed = useRef(false);
  useEffect(() => {
    if (!active && !followed.current) return;
    followed.current = active;
    const timer = setInterval(() => router.refresh(), seconds * 1_000);
    if (active) return () => clearInterval(timer);
    const stop = setTimeout(() => clearInterval(timer), settle * 1_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [active, seconds, settle, router]);
  return null;
}
