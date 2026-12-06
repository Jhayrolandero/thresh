import type { z } from "zod";

import type { TransferLeg } from "../domain/transfer-leg";
import { rpcErrorDto, toLegs, transfersDto } from "./dto/transfers";
import { HeliusError, HeliusHttpError, HeliusRpcError, HeliusShapeError } from "./errors";

export const HELIUS_MAINNET_URL = "https://mainnet.helius-rpc.com";
/** Helius allows 1 to 100 transfers per call. */
export const MAX_TRANSFERS_PER_CALL = 100;

const METHOD = "getTransfersByAddress";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type HeliusClientOptions = {
  apiKey: string;
  fetch: FetchLike;
  baseUrl?: string;
};

export type TransferPage = {
  legs: TransferLeg[];
  /** Helius' opaque paginationToken for the next (older) page; null on the last page. */
  nextCursor: string | null;
  /**
   * The signature of the page's last row as Helius sent it, before rows that are not money are left out of legs;
   * null for a page with no rows. Helius pages by row, so that transaction may go on into the next page.
   */
  lastSignature: string | null;
};

/** What history needs from a transfer source (Helius), newest first. */
export type TransfersSource = {
  getTransfers(address: string, query: { limit: number; cursor?: string }): Promise<TransferPage>;
};

export type HeliusClient = TransfersSource;

/**
 * Helius' getTransfersByAddress (Developer plan or higher, 10 credits a call; docs: helius.dev/docs/rpc/gettransfersbyaddress):
 * token and native SOL transfers of an owner address, one row per transfer, newest first. Mainnet only:
 * the devnet host answers "Method not found" (-32601, checked 2026-12-06).
 */
export function createHeliusClient(options: HeliusClientOptions): HeliusClient {
  const baseUrl = options.baseUrl ?? HELIUS_MAINNET_URL;
  return {
    async getTransfers(address, { limit, cursor }) {
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TRANSFERS_PER_CALL) throw new RangeError(`limit must be 1 to ${MAX_TRANSFERS_PER_CALL}`);
      const config = { limit, sortOrder: "desc", ...(cursor ? { paginationToken: cursor } : {}) };
      const dto = await call(options, baseUrl, [address, config], transfersDto);
      const rows = dto.result.data;
      return { legs: toLegs(dto), nextCursor: dto.result.paginationToken ?? null, lastSignature: rows.length > 0 ? rows[rows.length - 1].signature : null };
    },
  };
}

async function call<S extends z.ZodType>(options: HeliusClientOptions, baseUrl: string, params: unknown[], schema: S): Promise<z.output<S>> {
  let response: Response;
  try {
    // The key rides in the query string (Helius' way); it is never put in an error.
    response = await options.fetch(`${baseUrl}/?api-key=${encodeURIComponent(options.apiKey)}`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: METHOD, params }),
    });
  } catch {
    // The underlying error is dropped on purpose: we cannot vouch for what it carries.
    throw new HeliusError(`Helius ${METHOD} request failed (network)`, METHOD);
  }
  if (!response.ok) throw new HeliusHttpError(response.status, METHOD);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new HeliusShapeError(METHOD, ["body is not JSON"]);
  }

  const refused = rpcErrorDto.safeParse(body);
  if (refused.success) throw new HeliusRpcError(refused.data.error.code, METHOD);

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // Issue paths and codes only: never echo response values into errors.
    throw new HeliusShapeError(METHOD, parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`));
  }
  return parsed.data;
}
