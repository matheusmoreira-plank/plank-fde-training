"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

// Reruns the page on the server every few seconds while active, so a page
// that shows work in the background, such as the inbox's runs, follows it
// without a reload. Once the work is done it goes on for a few seconds
// more, since what follows the last change, such as a run's notice after
// its document is filed, can land a moment later. A new kick, such as the
// time a button started some work, follows the page for those seconds too.
export function AutoRefresh({
  active,
  kick,
  seconds = 3,
  settle = 10,
}: {
  active: boolean;
  kick?: number;
  seconds?: number;
  settle?: number;
}) {
  const router = useRouter();
  const followed = useRef(false);
  useEffect(() => {
    if (!active && !followed.current && kick === undefined) return;
    followed.current = active;
    const timer = setInterval(() => router.refresh(), seconds * 1_000);
    if (active) return () => clearInterval(timer);
    const stop = setTimeout(() => clearInterval(timer), settle * 1_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [active, kick, seconds, settle, router]);
  return null;
}
