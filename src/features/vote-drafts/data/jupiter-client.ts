import { z } from "zod";

/**
 * Jupiter Swap API, Metis v1: GET /quote then POST /swap-instructions (brief,
 * 2026-12-04: "quote + swap-instructions endpoints, the free lite host").
 * Keyless on lite-api.jup.ag. Jupiter's docs (read 2026-12-04) say the lite
 * host will be phased out for api.jup.ag (same paths) and recommend /swap/v2/build;
 * only this constant changes for the first move.
 */
export const JUPITER_SWAP_API = "https://lite-api.jup.ag/swap/v1";
const TIMEOUT_MS = 10_000;

const instructionDto = z.object({
  programId: z.string(),
  accounts: z.array(z.object({ pubkey: z.string(), isSigner: z.boolean(), isWritable: z.boolean() })),
  data: z.string(),
});
export type JupiterInstruction = z.infer<typeof instructionDto>;

const quoteDto = z
  .object({
    inputMint: z.string(),
    outputMint: z.string(),
    inAmount: z.string(),
    outAmount: z.string(),
    otherAmountThreshold: z.string(),
    slippageBps: z.number(),
    priceImpactPct: z.string(),
    routePlan: z.array(z.object({ swapInfo: z.object({ label: z.string().optional() }).loose() }).loose()),
  })
  .loose();

const swapInstructionsDto = z.object({
  computeBudgetInstructions: z.array(instructionDto).default([]),
  setupInstructions: z.array(instructionDto).default([]),
  swapInstruction: instructionDto,
  cleanupInstruction: instructionDto.nullable().optional(),
  otherInstructions: z.array(instructionDto).default([]),
  addressLookupTableAddresses: z.array(z.string()).default([]),
});

export type JupiterQuote = {
  inputMint: string;
  outputMint: string;
  inAmount: bigint;
  outAmount: bigint;
  /** The least the route accepts: outAmount less the slippage, baked into the swap instruction. */
  minOutAmount: bigint;
  slippageBps: number;
  /** In percent (Jupiter's field is a fraction: 0.044 is 4.4%, checked against a large quote, 2026-12-04). */
  priceImpactPct: number;
  /** DEX labels of the route. */
  route: string[];
  /** Jupiter's own response, sent back as is to /swap-instructions. */
  raw: unknown;
};

export type SwapInstructions = {
  setup: JupiterInstruction[];
  swap: JupiterInstruction;
  cleanup: JupiterInstruction | null;
  /** Instructions Jupiter adds outside setup/swap/cleanup; empty for these routes. */
  other: JupiterInstruction[];
  lookupTables: string[];
};

/** Route size levers, tried in order when the vault transaction is too big. */
export type RouteLimits = { maxAccounts?: number; onlyDirectRoutes?: boolean };

export type QuoteRequest = { inputMint: string; outputMint: string; amount: bigint; slippageBps: number; limits?: RouteLimits };

/** What drafting needs from Jupiter. */
export type SwapQuoter = {
  quote(request: QuoteRequest): Promise<JupiterQuote>;
  /** Instructions for the quote, with the vault as the user (it signs inside the Squads vault transaction). */
  swapInstructions(quote: JupiterQuote, userPublicKey: string): Promise<SwapInstructions>;
};

/** A quote or instructions request Jupiter refused, or an answer of the wrong shape. Its message is Jupiter's own words. */
export class JupiterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JupiterError";
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function createJupiterClient({ fetch, baseUrl = JUPITER_SWAP_API }: { fetch: FetchLike; baseUrl?: string }): SwapQuoter {
  async function call<S extends z.ZodType>(path: string, init: RequestInit, schema: S): Promise<z.output<S>> {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new JupiterError("Jupiter did not answer");
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const said = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error.slice(0, 160) : `HTTP ${response.status}`;
      throw new JupiterError(said);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new JupiterError("Jupiter answered in an unexpected shape");
    return parsed.data;
  }

  return {
    async quote({ inputMint, outputMint, amount, slippageBps, limits = {} }) {
      const params = new URLSearchParams({ inputMint, outputMint, amount: amount.toString(), slippageBps: String(slippageBps) });
      if (limits.maxAccounts !== undefined) params.set("maxAccounts", String(limits.maxAccounts));
      if (limits.onlyDirectRoutes) params.set("onlyDirectRoutes", "true");
      const dto = await call(`/quote?${params}`, { method: "GET" }, quoteDto);
      return toQuote(dto);
    },
    async swapInstructions(quote, userPublicKey) {
      const dto = await call(
        "/swap-instructions",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quoteResponse: quote.raw, userPublicKey, wrapAndUnwrapSol: true }) },
        swapInstructionsDto,
      );
      return { setup: dto.setupInstructions, swap: dto.swapInstruction, cleanup: dto.cleanupInstruction ?? null, other: dto.otherInstructions, lookupTables: dto.addressLookupTableAddresses };
    },
  };
}

export function toQuote(dto: z.output<typeof quoteDto>): JupiterQuote {
  const impact = Number(dto.priceImpactPct);
  if (!Number.isFinite(impact)) throw new JupiterError("Jupiter's quote has no price impact");
  return {
    inputMint: dto.inputMint,
    outputMint: dto.outputMint,
    inAmount: BigInt(dto.inAmount),
    outAmount: BigInt(dto.outAmount),
    minOutAmount: BigInt(dto.otherAmountThreshold),
    slippageBps: dto.slippageBps,
    priceImpactPct: impact * 100,
    route: dto.routePlan.flatMap((r) => (r.swapInfo.label ? [r.swapInfo.label] : [])),
    raw: dto,
  };
}
