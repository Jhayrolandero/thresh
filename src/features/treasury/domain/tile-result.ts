/**
 * What one dashboard tile shows. A failed source fails its own tile only:
 * "unavailable" is an expected gap we can explain (devnet has no pool data),
 * "error" is a source that did not answer.
 */
export type TileResult<T> =
  | { status: "ok"; data: T }
  | { status: "unavailable"; reason: string }
  | { status: "error"; message: string };

export const ok = <T>(data: T): TileResult<T> => ({ status: "ok", data });
export const unavailable = (reason: string): TileResult<never> => ({ status: "unavailable", reason });
export const failed = (message: string): TileResult<never> => ({ status: "error", message });
