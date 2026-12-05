/**
 * Which read may still change the side chat's selection. Each read starts with begin(): it aborts the one before, so only
 * the newest can apply its result; cancel() aborts the current one (a new chat, a sent message, a changed treasury,
 * network or wallet). A result applies only while its signal is not aborted. Plain objects, so it can be specified.
 */
export function createReadGate() {
  let current: AbortController | null = null;
  return {
    /** Starts a read: any earlier one is aborted. */
    begin(): AbortController {
      current?.abort();
      current = new AbortController();
      return current;
    },
    /** The selection changed: whatever is reading no longer applies. */
    cancel(): void {
      current?.abort();
      current = null;
    },
  };
}

export type ReadGate = ReturnType<typeof createReadGate>;
