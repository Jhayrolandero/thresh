/**
 * Errors carry the request path and status only: never headers, the key or a
 * raw fetch error, so they are safe to log.
 */
export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class CoinGeckoHttpError extends CoinGeckoError {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`CoinGecko ${path} returned HTTP ${status}`, path);
  }
}

export class CoinGeckoRateLimitError extends CoinGeckoHttpError {
  constructor(
    path: string,
    /** Seconds to wait, from the retry-after header; null when absent or unparseable. */
    readonly retryAfterSeconds: number | null,
  ) {
    super(429, path);
    this.message = `CoinGecko ${path} rate limited (429)${retryAfterSeconds === null ? "" : `, retry after ${retryAfterSeconds}s`}`;
  }
}

export class CoinGeckoShapeError extends CoinGeckoError {
  constructor(
    path: string,
    /** Where the response did not match, e.g. ["data.attributes.balances.0.decimals: expected number"]. */
    readonly issues: string[],
  ) {
    super(`CoinGecko ${path} returned an unexpected shape: ${issues.slice(0, 3).join("; ")}`, path);
  }
}
