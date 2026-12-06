import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { HistoryRow } from "./history-row";
import { transferRows } from "./transfer-rows";
import type { TransferLeg } from "./transfer-leg";
import { voteRow, type VoteEntry } from "./vote-rows";

/** The table: transfers (one per transaction) and votes in one list, newest first. */
export function buildHistoryRows(input: { legs: TransferLeg[]; votes: VoteEntry[]; treasury: { address: string; network: SolanaNetwork } }): HistoryRow[] {
  const rows = [...transferRows(input.legs, input.treasury), ...input.votes.map((v) => voteRow(v, input.treasury.network))];
  // Array.sort is stable: at the same minute, transfers keep the order Helius gave them.
  return rows.sort((a, b) => b.timeMs - a.timeMs);
}
