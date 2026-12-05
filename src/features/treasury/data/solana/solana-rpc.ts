import { z } from "zod";

import { SolanaRpcError, SolanaRpcRateLimitError } from "./errors";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type SolanaRpcOptions = {
  url: string;
  fetch: FetchLike;
  /** Retries after a 429, with 1s then 2s waits. Default 2. */
  rateLimitRetries?: number;
  sleep?: (ms: number) => Promise<void>;
};

export type RpcAccount = {
  owner: string;
  executable: boolean;
  lamports: number;
  /** Full data length (the RPC "space" field); data itself may be a slice. */
  space: number;
  data: Uint8Array;
};

export type RpcSignature = { signature: string; failed: boolean; blockTime: number | null };

/** One mint's balance in a wallet, summed over its token accounts (Token and Token-2022). */
export type RpcTokenBalance = { mint: string; amountRaw: string; decimals: number };

export type RpcInstruction = { programId: string; accounts: string[] };

/** A transaction reduced to what the Squads check reads: keys, signers, every instruction (inner ones too). */
export type RpcTransaction = {
  accountKeys: string[];
  signers: string[];
  instructions: RpcInstruction[];
};

/** One account getProgramAccounts returned: its address and the first ACCOUNT_DATA_SLICE bytes of its data. */
export type RpcProgramAccount = { pubkey: string; data: Uint8Array };

/** A getProgramAccounts filter: bytes (base58) at an offset of the account data. */
export type RpcMemcmpFilter = { memcmp: { offset: number; bytes: string } };

/** Every method takes an optional signal: aborting it cancels the request (and any 429 retry). */
export type SolanaRpc = {
  /** null when the account does not exist. Data is the first ACCOUNT_DATA_SLICE bytes. */
  getAccountInfo(address: string, signal?: AbortSignal): Promise<RpcAccount | null>;
  /** The same, with all of the account's data: for decoding a whole Squads member list, which can run past the slice. */
  getFullAccountInfo(address: string, signal?: AbortSignal): Promise<RpcAccount | null>;
  getSignaturesForAddress(address: string, limit: number, signal?: AbortSignal): Promise<RpcSignature[]>;
  /** null when the RPC no longer has the transaction. */
  getTransaction(signature: string, signal?: AbortSignal): Promise<RpcTransaction | null>;
  /** Native balance in lamports (0 for an account that does not exist). */
  getBalance(address: string, signal?: AbortSignal): Promise<number>;
  /** Token balances by mint, from both token programs; empty accounts are left out. */
  getTokenBalances(owner: string, signal?: AbortSignal): Promise<RpcTokenBalance[]>;
  /** Accounts of a program that match every filter, with a data slice (see ACCOUNT_DATA_SLICE). */
  getProgramAccounts(programId: string, filters: RpcMemcmpFilter[], signal?: AbortSignal): Promise<RpcProgramAccount[]>;
};

export const TOKEN_PROGRAM_IDS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
] as const;

/** Enough data for every check we run: a Squads header plus ~59 members, the Token-2022 account type byte. */
export const ACCOUNT_DATA_SLICE = 2048;

const accountInfoResult = z.object({
  value: z
    .object({
      owner: z.string(),
      executable: z.boolean(),
      lamports: z.number(),
      space: z.number().int().optional(),
      data: z.tuple([z.string(), z.literal("base64")]),
    })
    .nullable(),
});

const signaturesResult = z.array(
  z.object({ signature: z.string(), err: z.unknown().nullable(), blockTime: z.number().nullable().optional() }),
);

const compiledInstruction = z.object({ programIdIndex: z.number().int(), accounts: z.array(z.number().int()) });

const transactionResult = z
  .object({
    transaction: z.object({
      message: z.object({
        accountKeys: z.array(z.string()),
        header: z.object({ numRequiredSignatures: z.number().int() }),
        instructions: z.array(compiledInstruction),
      }),
    }),
    meta: z
      .object({
        loadedAddresses: z.object({ writable: z.array(z.string()), readonly: z.array(z.string()) }).optional(),
        innerInstructions: z.array(z.object({ instructions: z.array(compiledInstruction) })).nullable().optional(),
      })
      .nullable(),
  })
  .nullable();

const balanceResult = z.object({ value: z.number() });

const programAccountsResult = z.array(
  z.object({ pubkey: z.string(), account: z.object({ data: z.tuple([z.string(), z.literal("base64")]) }) }),
);

const tokenAccount = z.object({
  account: z.object({
    data: z.object({
      parsed: z.object({
        info: z.object({
          mint: z.string(),
          tokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.number().int() }),
        }),
      }),
    }),
  }),
});

// Accounts the RPC could not parse are skipped one by one, so one odd account cannot hide the rest.
const tokenAccountsResult = z.object({ value: z.array(z.unknown()) });

const rpcEnvelope = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});

export function createSolanaRpc(options: SolanaRpcOptions): SolanaRpc {
  const call = <S extends z.ZodType>(method: string, params: unknown[], schema: S, signal?: AbortSignal) =>
    request(options, { method, params, signal }, schema);

  async function accountInfo(address: string, slice: { offset: number; length: number } | null, signal?: AbortSignal): Promise<RpcAccount | null> {
    const config = { encoding: "base64", commitment: "confirmed", ...(slice ? { dataSlice: slice } : {}) };
    const result = await call("getAccountInfo", [address, config], accountInfoResult, signal);
    const value = result.value;
    if (!value) return null;
    const data = Uint8Array.from(Buffer.from(value.data[0], "base64"));
    return { owner: value.owner, executable: value.executable, lamports: value.lamports, space: value.space ?? data.length, data };
  }

  return {
    getAccountInfo(address, signal) {
      return accountInfo(address, { offset: 0, length: ACCOUNT_DATA_SLICE }, signal);
    },

    getFullAccountInfo(address, signal) {
      return accountInfo(address, null, signal);
    },

    async getSignaturesForAddress(address, limit, signal) {
      const result = await call("getSignaturesForAddress", [address, { limit, commitment: "confirmed" }], signaturesResult, signal);
      return result.map((s) => ({ signature: s.signature, failed: s.err != null, blockTime: s.blockTime ?? null }));
    },

    async getTransaction(signature, signal) {
      const result = await call(
        "getTransaction",
        [signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
        transactionResult,
        signal,
      );
      return result ? toTransaction(result) : null;
    },

    async getBalance(address, signal) {
      const result = await call("getBalance", [address, { commitment: "confirmed" }], balanceResult, signal);
      return result.value;
    },

    async getTokenBalances(owner, signal) {
      const totals = new Map<string, RpcTokenBalance>();
      for (const programId of TOKEN_PROGRAM_IDS) {
        const result = await call(
          "getTokenAccountsByOwner",
          [owner, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }],
          tokenAccountsResult,
          signal,
        );
        for (const raw of result.value) {
          const parsed = tokenAccount.safeParse(raw);
          if (!parsed.success) continue;
          const { mint, tokenAmount } = parsed.data.account.data.parsed.info;
          const previous = totals.get(mint);
          const amountRaw = (BigInt(previous?.amountRaw ?? "0") + BigInt(tokenAmount.amount)).toString();
          totals.set(mint, { mint, amountRaw, decimals: tokenAmount.decimals });
        }
      }
      return [...totals.values()].filter((t) => t.amountRaw !== "0");
    },

    async getProgramAccounts(programId, filters, signal) {
      const result = await call(
        "getProgramAccounts",
        [programId, { encoding: "base64", commitment: "confirmed", dataSlice: { offset: 0, length: ACCOUNT_DATA_SLICE }, filters }],
        programAccountsResult,
        signal,
      );
      return result.map((a) => ({ pubkey: a.pubkey, data: Uint8Array.from(Buffer.from(a.account.data[0], "base64")) }));
    },
  };
}

function toTransaction(tx: NonNullable<z.infer<typeof transactionResult>>): RpcTransaction {
  const message = tx.transaction.message;
  const loaded = tx.meta?.loadedAddresses;
  // Lookup-table addresses follow the static keys: writable first, then read-only.
  const keys = [...message.accountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
  const inner = (tx.meta?.innerInstructions ?? []).flatMap((group) => group.instructions);
  const instructions = [...message.instructions, ...inner].map((ix) => ({
    programId: keys[ix.programIdIndex] ?? "",
    accounts: ix.accounts.map((i) => keys[i] ?? ""),
  }));
  return { accountKeys: keys, signers: message.accountKeys.slice(0, message.header.numRequiredSignatures), instructions };
}

type RpcRequest = { method: string; params: unknown[]; signal?: AbortSignal };

async function request<S extends z.ZodType>(options: SolanaRpcOptions, call: RpcRequest, schema: S): Promise<z.output<S>> {
  const { method, signal } = call;
  const retries = options.rateLimitRetries ?? 2;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new SolanaRpcError(`Solana RPC ${method} was cancelled`, method);
    const outcome = await send(options, call);
    if (outcome === "rate-limited") {
      if (attempt >= retries) throw new SolanaRpcRateLimitError(method);
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    const parsed = schema.safeParse(outcome);
    // Never echo the response into the error: issue codes only.
    if (!parsed.success) throw new SolanaRpcError(`Solana RPC ${method} returned an unexpected shape`, method);
    return parsed.data;
  }
}

/** One POST. Returns the JSON-RPC result, or "rate-limited" for HTTP 429 / JSON-RPC 429. */
async function send(options: SolanaRpcOptions, { method, params, signal }: RpcRequest): Promise<unknown> {
  let response: Response;
  try {
    response = await options.fetch(options.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      ...(signal ? { signal } : {}),
    });
  } catch {
    // The underlying error is dropped on purpose: it can name the RPC host.
    throw new SolanaRpcError(`Solana RPC ${method} request failed (network or timeout)`, method);
  }
  if (response.status === 429) return "rate-limited";
  if (!response.ok) throw new SolanaRpcError(`Solana RPC ${method} returned HTTP ${response.status}`, method, response.status);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new SolanaRpcError(`Solana RPC ${method} returned a body that is not JSON`, method);
  }
  const envelope = rpcEnvelope.safeParse(body);
  if (!envelope.success) throw new SolanaRpcError(`Solana RPC ${method} returned an unexpected shape`, method);
  const { error, result } = envelope.data;
  if (error?.code === 429) return "rate-limited";
  if (error) throw new SolanaRpcError(`Solana RPC ${method} returned error ${error.code}`, method, error.code);
  return result ?? null;
}
