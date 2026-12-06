import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createHeliusClient } from "@/features/history/data/helius-client";
import { formatUnits, formatUtc } from "@/features/history/domain/format";
import type { TransferLeg } from "@/features/history/domain/transfer-leg";
import { transferRows } from "@/features/history/domain/transfer-rows";

const VAULT = "3AKLyQqJy2vtwPD1gbCXB7bCGxhyYf6k7nCRKPwS3idi";
const OTHER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const POOL = "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm";
const SOL = "So11111111111111111111111111111111111111111";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MAINNET = { address: VAULT, network: "mainnet" as const };

const leg = (over: Partial<TransferLeg>): TransferLeg => ({ signature: "sig1", blockTime: 1796391500, from: OTHER, to: VAULT, mint: SOL, rawAmount: "30000000", decimals: 9, ...over });

async function recordedLegs(): Promise<TransferLeg[]> {
  const body = readFileSync(new URL("../../../fixtures/helius/transfers-vault-mainnet.json", import.meta.url), "utf8");
  const client = createHeliusClient({ apiKey: "k", fetch: async () => new Response(body) });
  return (await client.getTransfers(VAULT, { limit: 25 })).legs;
}

describe("transferRows", () => {
  it("makes one row per transaction from the recorded response (2026-12-06): the USDC deposit carries its SOL leg in the detail", async () => {
    const rows = transferRows(await recordedLegs(), MAINNET);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: "tx:4CFt5C6ipBvizb8LFkZ46efGCHwJmd6AzKZFtuj4Utjy11QJ7oDvs36KisjojueoHyyNsZ2c1NmLvfzxv26ExBBM",
      kind: "transfer",
      title: "Deposit",
      titleTone: "up",
      detail: "USDC, plus 0.00148844 SOL",
      amount: "+0.5 USDC",
      amountTone: "up",
      address: "EtY4…iz8F",
      date: "2026-12-04 13:38",
      href: "https://explorer.solana.com/tx/4CFt5C6ipBvizb8LFkZ46efGCHwJmd6AzKZFtuj4Utjy11QJ7oDvs36KisjojueoHyyNsZ2c1NmLvfzxv26ExBBM",
    });
    expect(rows[1]).toMatchObject({ title: "Deposit", detail: "SOL", amount: "+0.03 SOL", address: "EtY4…iz8F" });
  });

  it("reads direction relative to the treasury: money to it is a deposit, money from it a withdrawal, with the other side as the counterparty", () => {
    const [deposit] = transferRows([leg({ from: OTHER, to: VAULT })], MAINNET);
    const [withdrawal] = transferRows([leg({ signature: "sig2", from: VAULT, to: OTHER, rawAmount: "1500000000" })], MAINNET);

    expect(deposit).toMatchObject({ title: "Deposit", amount: "+0.03 SOL", amountTone: "up", icon: "↓", address: "EtY4…iz8F" });
    expect(withdrawal).toMatchObject({ title: "Withdrawal", amount: "-1.5 SOL", amountTone: "down", titleTone: "down", icon: "↑", address: "EtY4…iz8F" });
  });

  it("counts native SOL like any coin and names a coin it doesn't know by its shortened mint", () => {
    const [row] = transferRows([leg({ mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", rawAmount: "2500000", decimals: 6 })], MAINNET);
    expect(row).toMatchObject({ amount: "+2.5 JUPy…DvCN", detail: "JUPy…DvCN" });
  });

  it("makes a transaction that moves coins both ways a Swap, selling one coin for another", () => {
    const [row] = transferRows(
      [
        leg({ signature: "swap", from: VAULT, to: POOL, mint: SOL, rawAmount: "5004000", decimals: 9 }),
        leg({ signature: "swap", from: POOL, to: VAULT, mint: USDC, rawAmount: "295500", decimals: 6 }),
      ],
      MAINNET,
    );
    expect(row).toMatchObject({ title: "Swap", detail: "SOL for USDC", amount: "-0.005004 SOL → +0.2955 USDC", amountTone: "neutral", address: "7qbR…UJnm" });
  });

  it("nets one coin that comes and goes in one transaction, and leaves out legs that don't touch the treasury", () => {
    expect(transferRows([leg({ rawAmount: "10" }), leg({ from: VAULT, to: OTHER, rawAmount: "10" })], MAINNET)).toEqual([]);
    expect(transferRows([leg({ from: OTHER, to: POOL }), leg({ from: VAULT, to: VAULT })], MAINNET)).toEqual([]);
    const [row] = transferRows([leg({ rawAmount: "1000000000" }), leg({ from: VAULT, to: OTHER, rawAmount: "10000000" })], MAINNET);
    expect(row).toMatchObject({ title: "Deposit", amount: "+0.99 SOL" });
  });

  it("shows no counterparty for a mint or burn, and links devnet transactions with ?cluster=devnet", () => {
    const [row] = transferRows([leg({ from: null, rawAmount: "7", decimals: 0 })], { address: VAULT, network: "devnet" });
    expect(row.address).toBe("—");
    expect(row.href).toBe("https://explorer.solana.com/tx/sig1?cluster=devnet");
  });
});

describe("format", () => {
  it("prints integer amounts exactly, with no float and no trailing zeros", () => {
    expect(formatUnits(BigInt("1488440"), 9)).toBe("0.00148844");
    expect(formatUnits(BigInt("500000"), 6)).toBe("0.5");
    expect(formatUnits(BigInt("123456789012345678901"), 9)).toBe("123456789012.345678901");
    expect(formatUnits(BigInt("42"), 0)).toBe("42");
    expect(formatUnits(BigInt("-2500000"), 6)).toBe("-2.5");
  });

  it("prints UTC dates: blockTime 1796391500 is 13:38 UTC, as on the design", () => {
    expect(formatUtc(1796391500 * 1000)).toBe("2026-12-04 13:38");
  });
});
