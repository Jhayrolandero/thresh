"use client";

import { useSyncExternalStore } from "react";

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, 1000);
  return () => clearInterval(id);
}
const readSeconds = () => Math.floor(Date.now() / 1000);

/** "just now", "42s ago", "3 min ago" from unix milliseconds; empty until the page is in the browser. */
export function CheckedAgo({ at }: { at: number }) {
  const now = useSyncExternalStore(subscribe, readSeconds, () => 0);
  if (now === 0) return null;
  const seconds = Math.max(0, now - Math.floor(at / 1000));
  if (seconds < 5) return <>just now</>;
  if (seconds < 60) return <>{seconds}s ago</>;
  return <>{Math.floor(seconds / 60)} min ago</>;
}
