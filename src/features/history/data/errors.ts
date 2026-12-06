/**
 * Errors name the method and the status or code only: never the URL (it carries the API key), headers
 * or a raw fetch error, so they are safe to log.
 */
export class HeliusError extends Error {
  constructor(
    message: string,
    readonly method: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class HeliusHttpError extends HeliusError {
  constructor(
    readonly status: number,
    method: string,
  ) {
    super(`Helius ${method} returned HTTP ${status}`, method);
  }
}

/** Helius answers HTTP 200 with an "error" body for a refused call (the devnet host: -32601 Method not found). */
export class HeliusRpcError extends HeliusError {
  constructor(
    readonly code: number,
    method: string,
  ) {
    super(`Helius ${method} failed with JSON-RPC error ${code}`, method);
  }
}

export class HeliusShapeError extends HeliusError {
  constructor(
    method: string,
    readonly issues: string[],
  ) {
    super(`Helius ${method} returned an unexpected shape: ${issues.slice(0, 3).join("; ")}`, method);
  }
}
