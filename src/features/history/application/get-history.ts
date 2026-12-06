import type { StoredDraft } from "@/features/vote-drafts/data/squad-draft-repository";
import type { SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { TransfersSource } from "../data/helius-client";
import type { TransferLeg } from "../domain/transfer-leg";
import type { VoteEntry } from "../domain/vote-rows";

/** Transfers per page (the first 25 rows, then 25 more each "Load older"). */
export const HISTORY_PAGE_SIZE = 25;
/** Votes whose memo and creator are read from chain per page: each costs reads on the RPC. A vote past this still lists, as "Details on chain". */
export const MAX_VOTES_READ = 40;

export type HistoryDeps = {
  /** Whether this request's wallet is a member of the treasury's Squad: the history is theirs only. */
  isMember: (address: string, network: SolanaNetwork) => Promise<boolean>;
  /** The watched treasury's id, for its drafts; null when it is not watched. */
  treasuryId: (address: string, network: SolanaNetwork) => Promise<string | null>;
  drafts: (treasuryId: string) => Promise<StoredDraft[]>;
  rules: (treasuryId: string) => Promise<{ id: string; text: string }[]>;
  reader: Pick<SquadsReader, "vaultMemo" | "transactionCreator">;
  /** null where there is no transfer source (devnet: Helius' devnet host does not have the method). */
  transfers: TransfersSource | null;
};

export type HistoryInput = {
  address: string;
  network: SolanaNetwork;
  /** The previous page's nextCursor: loads the next, older, page of transfers. */
  cursor?: string;
  /** The previous page's windowStartMs: votes from before it were already sent. */
  beforeMs?: number;
};

/** ok: transfers came; unavailable: no source on this network; failed: the source did not answer. */
export type TransfersState = "ok" | "unavailable" | "failed";

export type HistoryPage = {
  /** Every leg of the page, the held-back transaction's too: the client keeps them all and builds rows from what it has. */
  legs: TransferLeg[];
  transfers: TransfersState;
  /** Where the next, older, page of transfers starts; null when there is none. */
  nextCursor: string | null;
  /**
   * The transaction that may go on into the next page (the one of the page's last Helius row): not shown yet, so a
   * row never has legs missing. It shows, whole, after "Load older". null: the source ended, show everything.
   */
  heldSignature: string | null;
  /**
   * While older transfers remain, votes older than this page's oldest shown transaction wait for a later page, so
   * the list never shows a vote with transfers missing between it and the top. A page that shows nothing sends no
   * votes and carries the previous boundary on. null: no boundary yet, or no older page.
   */
  windowStartMs: number | null;
  votes: VoteEntry[];
};

export type HistoryResult = { status: "ok"; page: HistoryPage } | { status: "members_only" };

/**
 * One page of a treasury's history for a member: transfers in and out (Helius) and the votes Thresh drafted (our
 * own rows). If the transfer source fails the votes still come, flagged "failed". Anyone but a member gets
 * "members_only" and nothing is read: this runs in a server action too, which anyone can call.
 */
export async function getHistoryPage(deps: HistoryDeps, input: HistoryInput): Promise<HistoryResult> {
  const { address, network } = input;
  if (!(await deps.isMember(address, network))) return { status: "members_only" };

  const { legs, transfers, nextCursor, lastSignature } = await readTransfers(deps.transfers, address, input.cursor);
  // The raw last row's signature, not the last leg's: rows left out of legs (not money) can still belong to it.
  const heldSignature = nextCursor === null ? null : lastSignature;
  const shown = legs.filter((l) => l.signature !== heldSignature);
  const oldest = shown.length > 0 ? Math.min(...shown.map((l) => l.blockTime)) * 1000 : null;
  // Older transfers remain but this page shows none: there is nothing to place a vote against, so the votes wait
  // and the boundary stays where it was (resetting it would send every vote again on the next page).
  const showsNothing = nextCursor !== null && oldest === null;
  const windowStartMs = nextCursor === null ? null : (oldest ?? input.beforeMs ?? null);
  const votes = showsNothing ? [] : await readVotes(deps, { address, network, from: windowStartMs, before: input.beforeMs });
  return { status: "ok", page: { legs, transfers, nextCursor, heldSignature, windowStartMs, votes } };
}

async function readTransfers(source: TransfersSource | null, address: string, cursor: string | undefined) {
  const none = { legs: [], nextCursor: null, lastSignature: null };
  if (!source) return { ...none, transfers: "unavailable" as const };
  try {
    // One Helius call per page: no look-ahead. A transaction cut by the page end is held back instead.
    const page = await source.getTransfers(address, { limit: HISTORY_PAGE_SIZE, cursor });
    return { ...page, transfers: "ok" as const };
  } catch {
    return { ...none, transfers: "failed" as const };
  }
}

/** The landed votes drafted in [from, before), newest first, with the rule's words and the memo and creator from chain. */
async function readVotes(deps: HistoryDeps, window: { address: string; network: SolanaNetwork; from: number | null; before: number | undefined }): Promise<VoteEntry[]> {
  const treasuryId = await deps.treasuryId(window.address, window.network);
  if (!treasuryId) return [];
  const inWindow = (await deps.drafts(treasuryId))
    .filter((d) => d.status === "submitted")
    .filter((d) => (window.from === null || d.createdAt.getTime() >= window.from) && (window.before === undefined || d.createdAt.getTime() < window.before))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  if (inWindow.length === 0) return [];

  const rules = await deps.rules(treasuryId);
  return Promise.all(
    inWindow.map(async (draft, i): Promise<VoteEntry> => {
      const read = i < MAX_VOTES_READ;
      const [memo, creator] = read
        ? await Promise.all([
            deps.reader.vaultMemo(draft.multisig, draft.transactionIndex).catch(() => null),
            deps.reader.transactionCreator(draft.multisig, draft.transactionIndex).catch(() => null),
          ])
        : [null, null];
      return {
        draftId: draft.id,
        transactionIndex: draft.transactionIndex,
        signature: draft.signature,
        proposalPda: draft.proposalPda,
        rule: rules.find((r) => r.id === draft.ruleId)?.text ?? null,
        memo,
        creator,
        createdAtMs: draft.createdAt.getTime(),
      };
    }),
  );
}
