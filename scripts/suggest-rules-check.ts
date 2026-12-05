/**
 * Live check of the rule cards under a checked address: the real model and
 * live data, the same suggestRules the chat calls. Prints each card's text and
 * status and the wall time of each run (sources are cached for a minute, so a
 * first run reads cold). Never prints env values.
 * Run: pnpm suggest:check <address> [network=mainnet] [runs=3]
 */
import { config } from "dotenv";

import { suggestRules } from "@/features/rules/application/server-rules";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

config({ quiet: true });

async function main() {
  const [address, network = "mainnet", runs = "3"] = process.argv.slice(2);
  if (!address) throw new Error("usage: pnpm suggest:check <address> [network] [runs]");
  for (let run = 1; run <= Number(runs); run++) {
    const started = Date.now();
    const result = await suggestRules({ address, network: network as SolanaNetwork }, []);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`run ${run} (${seconds}s): ${result.status}`);
    if (result.status !== "ok") console.log(`  ${result.reason}`);
    else for (const c of result.cards) console.log(`  [${c.result?.status ?? "no check"}] ${c.text}${c.reason ? ` (${c.reason})` : ""}`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "failed");
  process.exit(1);
});
