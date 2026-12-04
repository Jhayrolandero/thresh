import { isAddressBytes } from "../../domain/address-candidates";
import type { SolanaNetwork, SquadsActivity } from "../../domain/solana-account";
import { InvalidAddressError, SolanaRpcRateLimitError } from "./errors";
import type { RpcTransaction, SolanaRpc } from "./solana-rpc";
import { SQUADS_V4_PROGRAM_ID, deriveSquadsVault } from "./squads";

/**
 * Recent transactions read per check. Small on purpose: the public RPC
 * rate-limits getTransaction hard (a batch of 25 got 429s, 2026-12-04).
 */
export const SQUADS_ACTIVITY_LIMIT = 6;
/** Vault indexes tried when matching a Squads account to the address. */
const VAULT_INDEXES = [0, 1, 2, 3];

/**
 * Is this system-owned address a Squads v4 vault? Reads its last few
 * transactions one by one and stops at the first proof: a Squads instruction
 * that lists the address as a non-signer and has an account whose vault PDA
 * is the address. Signing Squads transactions means member or proposer, never
 * vault (a PDA cannot sign), so one such transaction is enough for "member".
 * "none" needs every transaction read: if any could not be read, the answer
 * is "unknown" with the count that was read. Checked live 2026-12-04: the
 * Pyth ops vault's recent transactions are all Jupiter DCA fills, so it reads
 * as "none". The signal cancels the reads (and throws).
 */
export async function squadsActivity(
  rpc: Pick<SolanaRpc, "getSignaturesForAddress" | "getTransaction">,
  network: SolanaNetwork,
  address: string,
  { limit = SQUADS_ACTIVITY_LIMIT, signal }: { limit?: number; signal?: AbortSignal } = {},
): Promise<SquadsActivity> {
  if (!isAddressBytes(address)) throw new InvalidAddressError();
  const signatures = await rpc.getSignaturesForAddress(address, limit, signal);

  let transactionsRead = 0;
  let squadsTransactions = 0;
  let signedSquads = 0;
  const summary = (verdict: SquadsActivity["verdict"], vaultOf?: SquadsActivity["vaultOf"]): SquadsActivity => ({
    address,
    network,
    verdict,
    signaturesChecked: signatures.length,
    transactionsRead,
    squadsTransactions,
    ...(vaultOf ? { vaultOf } : {}),
  });

  for (const { signature } of signatures) {
    let tx: RpcTransaction | null;
    try {
      tx = await rpc.getTransaction(signature, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      // Still limited after the client's retries: stop and report what we read.
      if (error instanceof SolanaRpcRateLimitError) break;
      continue;
    }
    if (!tx) continue;
    transactionsRead += 1;

    const squadsInstructions = tx.instructions.filter((ix) => ix.programId === SQUADS_V4_PROGRAM_ID);
    if (squadsInstructions.length === 0) continue;
    squadsTransactions += 1;
    if (tx.signers.includes(address)) {
      signedSquads += 1;
      continue;
    }
    const vaultOf = findVaultOwner(address, squadsInstructions.flatMap((ix) => ix.accounts));
    if (vaultOf) return summary("vault", vaultOf);
  }

  if (signedSquads > 0) return summary("member");
  // Some transactions went unread: one of them could have been the proof.
  if (transactionsRead < signatures.length) return summary("unknown");
  return summary("none");
}

function findVaultOwner(address: string, accounts: string[]): SquadsActivity["vaultOf"] | undefined {
  for (const multisig of new Set(accounts)) {
    if (multisig === address || !isAddressBytes(multisig)) continue;
    for (const vaultIndex of VAULT_INDEXES) {
      if (deriveSquadsVault(multisig, vaultIndex) === address) return { multisig, vaultIndex };
    }
  }
  return undefined;
}
