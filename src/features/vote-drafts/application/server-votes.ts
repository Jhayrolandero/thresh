import "server-only";

import { Connection, VersionedTransaction } from "@solana/web3.js";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { SquadDraftRepository } from "../data/squad-draft-repository";
import { confirmSignature, programLogs, rawLogs, simulate } from "../data/squads-chain";
import { compileVote, matchesVote, measuredVoteInstructions, readVoteState } from "../data/vote-chain";
import { votePagePath } from "../domain/vote-draft";
import type { VoteAction } from "../domain/vote-rights";
import { VoteSendError, loadVote, prepareVote, submitVote, type VoteChain, type VoteDeps } from "./vote-on-draft";

/**
 * The network's chain for voting: its RPC from env and nothing else. No
 * proposer key is read on this path (Thresh's keys stay with drafting, in
 * server-vote-drafts.ts): members sign their own votes.
 */
export function serverVoteChain(network: SolanaNetwork): VoteChain {
  const connection = new Connection(readSolanaRpcUrl(network), "confirmed");
  return {
    read: (multisig, transactionIndex) => readVoteState(connection, multisig, transactionIndex),
    instructions: (input) => measuredVoteInstructions(connection, input),
    async compile(member, built) {
      const { blockhash } = await connection.getLatestBlockhash("confirmed");
      return compileVote(member, blockhash, built);
    },
    simulate: (tx) => simulate(connection, tx),
    async sendAndConfirm(tx) {
      let signature: string;
      try {
        signature = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
      } catch (error) {
        throw new VoteSendError(`Solana refused the vote: ${programLogs(error)}. If you waited a while before signing, try again.`, rawLogs(error));
      }
      try {
        await confirmSignature(connection, signature);
      } catch {
        throw new VoteSendError(`The vote was sent but not confirmed yet (${signature}). Check it on Solana Explorer before trying again.`);
      }
      return signature;
    },
    matches: matchesVote,
    decode: (base64) => VersionedTransaction.deserialize(Buffer.from(base64, "base64")),
  };
}

function serverVoteDeps(): VoteDeps {
  return { drafts: new SquadDraftRepository(createServerDb()), chain: serverVoteChain };
}

/** The vote page of a stored draft (the Telegram Mini App opens with the draft id only); null when there is no such draft. */
export async function votePathOf(draftId: string): Promise<string | null> {
  const drafts = new SquadDraftRepository(createServerDb());
  // A suggestion's page is the vote page path too (its id), before and after a member creates it.
  const found = (await drafts.getWithTreasury(draftId)) ?? (await drafts.getSuggestion(draftId));
  return found ? votePagePath(found.treasury.address, found.treasury.network, draftId) : null;
}

export const getVote = (draftId: string, wallet: string | null) => loadVote(serverVoteDeps(), draftId, wallet);
export const prepareServerVote = (draftId: string, wallet: string | null, action: VoteAction) => prepareVote(serverVoteDeps(), draftId, wallet, action);
export const submitServerVote = (draftId: string, wallet: string | null, action: VoteAction, signed: string) => submitVote(serverVoteDeps(), draftId, wallet, action, signed);
