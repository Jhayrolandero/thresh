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
 * vault (a PDA cannot sign). Checked live 2026-12-04: the Pyth ops vault's
 * recent transactions are all Jupiter DCA fills, so it reads as "none".
 */
export async function squadsActivity(
  rpc: Pick<SolanaRpc, "getSignaturesForAddress" | "getTransaction">,
  network: SolanaNetwork,
  address: string,
  limit = SQUADS_ACTIVITY_LIMIT,
): Promise<SquadsActivity> {
  if (!isAddressBytes(address)) throw new InvalidAddressError();
  const signatures = await rpc.getSignaturesForAddress(address, limit);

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
      tx = await rpc.getTransaction(signature);
    } catch (error) {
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

  if (signatures.length > 0 && transactionsRead === 0) return summary("unknown");
  return summary(signedSquads > 0 ? "member" : "none");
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
