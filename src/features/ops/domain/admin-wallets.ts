/** ADMIN_WALLETS: comma-separated wallet addresses, trimmed. Unset or empty means nobody is an operator. */
export function parseAdminWallets(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

/**
 * Whether this wallet is an operator. The match is exact: a base58 address is case-sensitive, so
 * a wallet that differs only by case is a different wallet.
 */
export function isAdminWallet(wallet: string | null | undefined, raw: string | undefined): boolean {
  if (!wallet) return false;
  return parseAdminWallets(raw).includes(wallet);
}
