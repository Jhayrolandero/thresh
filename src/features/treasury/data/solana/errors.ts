/**
 * Errors carry the RPC method and a status or JSON-RPC code only: never the
 * RPC URL (it can embed a provider key) or a raw fetch error.
 */
export class SolanaRpcError extends Error {
  constructor(
    message: string,
    readonly method: string,
    /** HTTP status or JSON-RPC error code, when there was one. */
    readonly code: number | null = null,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class SolanaRpcRateLimitError extends SolanaRpcError {
  constructor(method: string) {
    super(`Solana RPC ${method} is rate limited (429)`, method, 429);
  }
}

export class InvalidAddressError extends Error {
  constructor() {
    super("not a Solana address (base58 of 32 bytes)");
    this.name = "InvalidAddressError";
  }
}
