"use client";

import { useSyncExternalStore } from "react";

const STEP_MS = 30_000;

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, STEP_MS);
  return () => clearInterval(id);
}
const read = () => Math.floor(Date.now() / STEP_MS) * STEP_MS;

/**
 * The time in the browser, in unix milliseconds, moving every 30 seconds; 0 until the page is
 * in the browser, so what is drawn from it (a relative time, a "New" badge) is never a server guess.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, read, () => 0);
}
