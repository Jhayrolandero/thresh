"use client";

import { useSyncExternalStore } from "react";

/**
 * A count of login and logout changes in this page, so client parts that
 * read the session through server actions (the vote panel) can read it again
 * without a reload: router.refresh() re-renders server components but leaves
 * client state as it was. Bumped by the login dialog and by Log out.
 */
let version = 0;
const listeners = new Set<() => void>();

export function announceSessionChange(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const sessionVersion = (): number => version;

/** The session's change count; a component re-renders (and can refetch) when someone logs in or out here. */
export function useSessionVersion(): number {
  return useSyncExternalStore(subscribeSession, sessionVersion, () => 0);
}
