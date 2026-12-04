/**
 * The watch loop, run locally: one tick now, then one every WATCH_INTERVAL_MS
 * (default 300000, five minutes). A tick reads every watched treasury, finds
 * new payments out, big price moves and rules that broke or came back, stores
 * the alerts, drafts a devnet vote for a broken rule where Thresh can propose,
 * and posts to each treasury's linked Telegram group. Logs one line per
 * treasury; never a key, a token or a connection string.
 * Run: pnpm watch            (loop)
 *      pnpm watch:once       (one tick, then the summary, then exit)
 */
import { config } from "dotenv";

import type { TreasuryResult } from "@/features/watch/application/process-treasury";
import { runServerWatchTick } from "@/features/watch/application/server-watch";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

config({ quiet: true });

const DEFAULT_INTERVAL_MS = 300_000;
const once = process.argv.includes("--once");

function intervalMs(): number {
  const value = Number(process.env.WATCH_INTERVAL_MS);
  return Number.isFinite(value) && value >= 1000 ? value : DEFAULT_INTERVAL_MS;
}

const stamp = () => new Date().toISOString().slice(11, 19);

function line(r: TreasuryResult): string {
  const parts = [`${stamp()} ${r.network} ${shortenAddress(r.address)} ${r.status}`];
  if (r.status === "busy") {
    parts.push("left to the tick already running");
  } else if (r.status === "ok") {
    parts.push(`alerts=${r.alerts} posted=${r.posted}${r.postFailed ? ` post_failed=${r.postFailed}` : ""}${r.baseline ? " (payments baseline)" : ""}`);
    if (r.deferredPayments) parts.push(`deferred_payments=${r.deferredPayments}`);
    if (r.notes.length) parts.push(`| ${r.notes.join(" ")}`);
  } else {
    parts.push(r.error ?? "");
  }
  return parts.join(" ");
}

async function tick(): Promise<boolean> {
  try {
    const summary = await runServerWatchTick((r) => console.log(line(r)));
    // busy is not a failure: another tick holds that treasury and does its work.
    const ok = summary.treasuries.filter((t) => t.status === "ok" || t.status === "busy").length;
    const busy = summary.treasuries.filter((t) => t.status === "busy").length;
    const alerts = summary.treasuries.reduce((n, t) => n + t.alerts, 0);
    console.log(`${stamp()} tick done: ${summary.treasuries.length} treasuries, ${ok} ok (${busy} busy), ${alerts} new alerts, ${(summary.durationMs / 1000).toFixed(1)}s`);
    return ok === summary.treasuries.length;
  } catch (error) {
    // The message of a driver error can echo connection details: print the type only.
    console.error(`${stamp()} tick failed (${error instanceof Error ? error.name : "unknown error"})`);
    return false;
  }
}

async function main() {
  if (once) {
    process.exit((await tick()) ? 0 : 1);
  }
  console.log(`watching every ${Math.round(intervalMs() / 1000)}s (Ctrl+C to stop)`);
  for (;;) {
    const started = Date.now();
    await tick();
    await new Promise((resolve) => setTimeout(resolve, Math.max(1000, intervalMs() - (Date.now() - started))));
  }
}

void main();
