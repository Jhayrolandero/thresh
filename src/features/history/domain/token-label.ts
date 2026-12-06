import { shortenAddress } from "@/features/treasury/domain/solana-address";

/** Helius writes native SOL (and WSOL, in its default merged mode) under this mint: one more 1 than the wrapped-SOL mint. */
export const HELIUS_NATIVE_SOL_MINT = "So11111111111111111111111111111111111111111";

/** The coins a Solana treasury commonly holds, by mint. Any other mint is shown shortened: this map is not a registry. */
const KNOWN_SYMBOLS: Record<string, string> = {
  [HELIUS_NATIVE_SOL_MINT]: "SOL",
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "PYUSD",
};

export const isNativeSol = (mint: string) => KNOWN_SYMBOLS[mint] === "SOL";

export const tokenLabel = (mint: string): string => KNOWN_SYMBOLS[mint] ?? shortenAddress(mint);
