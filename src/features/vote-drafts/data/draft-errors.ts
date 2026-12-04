/** A send or confirm failure. Its message carries program errors only, never the RPC URL or a key. */
export class DraftTransactionError extends Error {
  constructor(
    message: string,
    readonly signature: string | null,
  ) {
    super(message);
    this.name = "DraftTransactionError";
  }
}
