/**
 * A send or confirm failure. Its message carries program errors only, never
 * the RPC URL or a key. outcome "failed": the draft did not land (refused at
 * send, or failed on chain); "unknown": it was sent but not confirmed in time,
 * so it may still land (the pending row is settled later from chain).
 */
export class DraftTransactionError extends Error {
  constructor(
    message: string,
    readonly signature: string | null,
    readonly outcome: "failed" | "unknown" = "failed",
    /** The simulation log lines of a refused send (empty otherwise). */
    readonly logs: readonly string[] = [],
  ) {
    super(message);
    this.name = "DraftTransactionError";
  }
}
