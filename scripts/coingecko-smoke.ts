/**
 * Live check: wallet balances for the Pyth ops treasury. Prints counts and
 * totals only, never the key or raw errors.
 * Run: pnpm cg:smoke
 */
import { config } from "dotenv";

import { CoinGeckoError, CoinGeckoHttpError } from "@/features/treasury/data/coingecko/errors";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";

config({ quiet: true });

const PYTH_OPS_TREASURY = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

async function main() {
  const balances = await createServerCoinGeckoClient().getWalletBalances(PYTH_OPS_TREASURY);
  const priced = balances.holdings.filter((h) => h.valueUsd !== null).length;

  console.log("Pyth ops treasury (solana)");
  console.log(`holdings: ${balances.holdings.length} (reported ${balances.holdingCount}, priced ${priced})`);
  console.log(`pages: ${balances.pagesFetched}${balances.truncated ? " (truncated at the page cap)" : ""}`);
  console.log(`total value: ${usd.format(balances.totalValueUsd)}`);
  console.log(COINGECKO_ATTRIBUTION);
}

main().catch((error: unknown) => {
  // Our errors carry path + status only. Anything else: name only.
  if (error instanceof CoinGeckoError) {
    const status = error instanceof CoinGeckoHttpError ? ` (status ${error.status})` : "";
    console.error(`FAIL: ${error.name}${status}: ${error.message}`);
  } else {
    const e = error as { name?: string; message?: string };
    const ours = e.message === "COIN_GECKO_KEY is not set";
    console.error(`FAIL: ${ours ? e.message : (e.name ?? "Error")}`);
  }
  process.exit(1);
});
