import "server-only";

import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { createJupiterClient } from "../data/jupiter-client";
import { SquadDraftRepository } from "../data/squad-draft-repository";
import { confirmSignature, createSquadsReader, measureMemberCreate, programLogs, simulateVaultMessage } from "../data/squads-chain";
import { builtFrom, matchesVote } from "../data/vote-chain";
import { loadSuggestion, prepareCreate, submitCreate, type CreateChain, type CreateDeps } from "./create-proposal";
import { VoteSendError } from "./vote-on-draft";

/**
 * The network's chain for a member's create (Level 1): its RPC from env and Jupiter on mainnet, nothing else. No
 * proposer key is read on this path: the member signs and pays.
 */
export function serverCreateChain(network: SolanaNetwork): CreateChain {
  const connection = new Connection(readSolanaRpcUrl(network), "confirmed");
  return {
    reader: createSquadsReader(connection),
    jupiter: network === "mainnet" ? createJupiterClient({ fetch }) : null,
    simulateVault: (plan, feePayer) => simulateVaultMessage(connection, plan, new PublicKey(feePayer)),
    build: (plan, member) => measureMemberCreate(connection, plan, new PublicKey(member)),
    async send(tx) {
      try {
        return await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
      } catch (error) {
        throw new VoteSendError(`Solana refused the proposal: ${programLogs(error)}. Review again.`);
      }
    },
    async confirm(signature) {
      await confirmSignature(connection, signature);
    },
    decode: (base64) => VersionedTransaction.deserialize(Buffer.from(base64, "base64")),
    expected: builtFrom,
    matches: matchesVote,
  };
}

function serverCreateDeps(): CreateDeps {
  return { store: new SquadDraftRepository(createServerDb()), chain: serverCreateChain, now: Date.now };
}

export const getSuggestion = (id: string, wallet: string | null) => loadSuggestion(serverCreateDeps(), id, wallet);
export const prepareServerCreate = (id: string, wallet: string | null) => prepareCreate(serverCreateDeps(), id, wallet);
export const submitServerCreate = (id: string, wallet: string | null, signed: string) => submitCreate(serverCreateDeps(), id, wallet, signed);
