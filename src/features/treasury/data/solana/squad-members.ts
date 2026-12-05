import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState, type DecodedMultisigState } from "./squads";
import type { SolanaRpc } from "./solana-rpc";

/**
 * A Squads v4 multisig read whole from the chain: null when the account does not exist, is not owned
 * by the Squads program, or does not decode as a Multisig. Reads the full account (no data slice),
 * so a Squad with a long member list is decoded in full. Throws when the chain can't be read.
 */
export async function readSquad(rpc: Pick<SolanaRpc, "getFullAccountInfo">, multisig: string, signal?: AbortSignal): Promise<DecodedMultisigState | null> {
  const account = await rpc.getFullAccountInfo(multisig, signal);
  if (!account || account.owner !== SQUADS_V4_PROGRAM_ID) return null;
  return decodeSquadsMultisigState(account.data);
}

/** The member keys of a Squads v4 multisig (see readSquad), or null when it is not one. */
export async function readSquadMembers(rpc: Pick<SolanaRpc, "getFullAccountInfo">, multisig: string, signal?: AbortSignal): Promise<string[] | null> {
  return (await readSquad(rpc, multisig, signal))?.members.map((m) => m.key) ?? null;
}
