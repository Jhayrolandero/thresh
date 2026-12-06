import { explorerTxUrl } from "@/features/vote-drafts/domain/vote-draft";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { formatUnits, formatUtc } from "./format";
import type { HistoryRow } from "./history-row";
import { isNativeSol, tokenLabel } from "./token-label";
import type { TransferLeg } from "./transfer-leg";

/** What one coin did in one transaction, relative to the treasury: what is left after what came in and went out is counted. */
type Net = { mint: string; decimals: number; direction: "in" | "out"; raw: bigint; counterparty: string | null };

const NONE = "—";

/**
 * One row per transaction, not per leg: a token deposit also brings the SOL for the vault's token account,
 * and Explorer opens a transaction, so the extra legs go into the detail line. Legs that don't touch the
 * treasury, or that move from it to itself, are left out.
 */
export function transferRows(legs: TransferLeg[], treasury: { address: string; network: SolanaNetwork }): HistoryRow[] {
  const bySignature = new Map<string, TransferLeg[]>();
  for (const leg of legs) bySignature.set(leg.signature, [...(bySignature.get(leg.signature) ?? []), leg]);

  const rows: HistoryRow[] = [];
  for (const [signature, group] of bySignature) {
    const nets = netPerCoin(group, treasury.address);
    if (nets.length === 0) continue;
    const timeMs = Math.min(...group.map((l) => l.blockTime)) * 1000;
    rows.push({ ...describe(nets), id: `tx:${signature}`, kind: "transfer", timeMs, date: formatUtc(timeMs), href: explorerTxUrl(signature, treasury.network) });
  }
  return rows;
}

function netPerCoin(legs: TransferLeg[], treasury: string): Net[] {
  const byMint = new Map<string, { net: bigint; decimals: number; biggestIn: { raw: bigint; who: string | null }; biggestOut: { raw: bigint; who: string | null } }>();
  for (const leg of legs) {
    const incoming = leg.to === treasury;
    const outgoing = leg.from === treasury;
    if (incoming === outgoing) continue; // not ours, or a move from the treasury to itself
    const raw = BigInt(leg.rawAmount);
    const entry = byMint.get(leg.mint) ?? { net: BigInt(0), decimals: leg.decimals, biggestIn: { raw: BigInt(-1), who: null }, biggestOut: { raw: BigInt(-1), who: null } };
    entry.net += incoming ? raw : -raw;
    const side = incoming ? entry.biggestIn : entry.biggestOut;
    if (raw > side.raw) {
      side.raw = raw;
      side.who = incoming ? leg.from : leg.to;
    }
    byMint.set(leg.mint, entry);
  }
  const nets: Net[] = [];
  for (const [mint, e] of byMint) {
    if (e.net === BigInt(0)) continue;
    const direction = e.net > BigInt(0) ? "in" : "out";
    nets.push({ mint, decimals: e.decimals, direction, raw: e.net > BigInt(0) ? e.net : -e.net, counterparty: direction === "in" ? e.biggestIn.who : e.biggestOut.who });
  }
  return nets;
}

/** The leg a row is about: a token over SOL (the SOL beside a token deposit is account rent), else the biggest. */
function mainLeg(nets: Net[]): Net {
  const tokens = nets.filter((n) => !isNativeSol(n.mint));
  const pool = tokens.length > 0 ? tokens : nets;
  return pool.reduce((best, n) => (n.raw > best.raw ? n : best));
}

const amountText = (n: Net) => `${formatUnits(n.raw, n.decimals)} ${tokenLabel(n.mint)}`;
const who = (n: Net) => (n.counterparty ? shortenAddress(n.counterparty) : NONE);

type Described = Pick<HistoryRow, "icon" | "iconTone" | "title" | "titleTone" | "detail" | "amount" | "amountTone" | "address">;

function describe(nets: Net[]): Described {
  const ins = nets.filter((n) => n.direction === "in");
  const outs = nets.filter((n) => n.direction === "out");

  if (ins.length > 0 && outs.length > 0) {
    // Both ways in one transaction: a swap (the vault sold one coin for another).
    const sold = mainLeg(outs);
    const got = mainLeg(ins);
    return {
      icon: "⇄",
      iconTone: "muted",
      title: "Swap",
      titleTone: "neutral",
      detail: `${tokenLabel(sold.mint)} for ${tokenLabel(got.mint)}`,
      amount: `-${amountText(sold)} → +${amountText(got)}`,
      amountTone: "neutral",
      address: who(sold),
    };
  }

  const incoming = ins.length > 0;
  const main = mainLeg(nets);
  const extras = nets.filter((n) => n !== main).map((n) => `, plus ${amountText(n)}`);
  return {
    icon: incoming ? "↓" : "↑",
    iconTone: incoming ? "up" : "down",
    title: incoming ? "Deposit" : "Withdrawal",
    titleTone: incoming ? "up" : "down",
    detail: tokenLabel(main.mint) + extras.join(""),
    amount: `${incoming ? "+" : "-"}${amountText(main)}`,
    amountTone: incoming ? "up" : "down",
    address: who(main),
  };
}
