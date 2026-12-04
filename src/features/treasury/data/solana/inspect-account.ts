import { isAddressBytes } from "../../domain/address-candidates";
import type { AccountInspection, AccountKind, SolanaNetwork } from "../../domain/solana-account";
import { InvalidAddressError } from "./errors";
import type { RpcAccount, SolanaRpc } from "./solana-rpc";
import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisig, deriveSquadsVault, hasMultisigDiscriminator } from "./squads";

export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** SPL mint size; Token-2022 mints with extensions are longer and carry account type 1 at byte 165. */
const MINT_SIZE = 82;
const TOKEN_2022_ACCOUNT_TYPE_OFFSET = 165;
const TOKEN_2022_MINT_TYPE = 1;

/**
 * Reads one account (getAccountInfo) on the network the rpc serves and says
 * what it is. Throws InvalidAddressError before any network call for a
 * non-address. The signal cancels the request.
 */
export async function inspectSolanaAccount(
  rpc: Pick<SolanaRpc, "getAccountInfo">,
  network: SolanaNetwork,
  address: string,
  signal?: AbortSignal,
): Promise<AccountInspection> {
  if (!isAddressBytes(address)) throw new InvalidAddressError();
  return classifyAccount(address, network, await rpc.getAccountInfo(address, signal));
}

/** Pure: owner + executable + data decide the kind. Exported for tests. */
export function classifyAccount(address: string, network: SolanaNetwork, account: RpcAccount | null): AccountInspection {
  if (!account) {
    return { address, network, kind: "empty_account", owner: null, executable: false, lamports: 0, dataLength: 0 };
  }
  const base = {
    address,
    network,
    owner: account.owner,
    executable: account.executable,
    lamports: account.lamports,
    dataLength: account.space,
  };
  const kind = kindOf(account);
  if (kind !== "squads_multisig") return { ...base, kind };

  const decoded = decodeSquadsMultisig(account.data);
  // Discriminator matched but the layout did not: say what we can prove, not more.
  if (!decoded) return { ...base, kind: "other_account" };
  return {
    ...base,
    kind,
    multisig: {
      threshold: decoded.threshold,
      memberCount: decoded.memberCount,
      voterCount: decoded.voterCount,
      vaultAddress: deriveSquadsVault(address, 0),
      vaultIndex: 0,
    },
  };
}

function kindOf(account: RpcAccount): AccountKind {
  if (account.lamports === 0 && account.space === 0) return "empty_account";
  if (account.executable) return "program";
  // A system-owned account with data is a nonce account, not a wallet.
  if (account.owner === SYSTEM_PROGRAM_ID) return account.space === 0 ? "wallet" : "other_account";
  if (account.owner === SQUADS_V4_PROGRAM_ID && hasMultisigDiscriminator(account.data)) return "squads_multisig";
  if (isMint(account)) return "token_mint";
  return "other_account";
}

function isMint(account: RpcAccount): boolean {
  if (account.owner === TOKEN_PROGRAM_ID) return account.space === MINT_SIZE;
  if (account.owner !== TOKEN_2022_PROGRAM_ID) return false;
  if (account.space === MINT_SIZE) return true;
  return account.space > TOKEN_2022_ACCOUNT_TYPE_OFFSET && account.data[TOKEN_2022_ACCOUNT_TYPE_OFFSET] === TOKEN_2022_MINT_TYPE;
}
