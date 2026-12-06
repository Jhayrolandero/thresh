import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** pending: waiting for a treasury tap; picked: a tap claimed it. */
export const CHOICE_STATUSES = ["pending", "picked"] as const;
export type ChoiceStatus = (typeof CHOICE_STATUSES)[number];

/** treasury: a "Which treasury?" question; vote_rule and change_rule: a "Which rule?" question (see rule-choice.ts). */
export const CHOICE_KINDS = ["treasury", "vote_rule", "change_rule"] as const;
export type ChoiceKind = (typeof CHOICE_KINDS)[number];

/** A "Which treasury?" question waiting for a tap: the member's request, kept to continue it. */
export type TreasuryChoiceRequest = {
  kind: "treasury";
  id: string;
  chatId: number;
  askedBy: number | null;
  /** The member's message (for the reply thread). */
  messageId: number;
  /** The question without the @mention. */
  text: string;
  replyTo: { text: string; messageId: number } | null;
  /** The likely treasuries, most likely first. */
  treasuryIds: string[];
  /** The bot message the buttons are on; null until it is sent. */
  pickerMessageId: number | null;
  status: ChoiceStatus;
  expiresAt: Date;
};

/** How long the buttons work (the same as a proposal's Save), for a "Which rule?" question too. */
export const CHOICE_TTL_MS = 10 * 60 * 1000;
/** Treasuries per page of buttons: the rest are behind "More…". */
export const CHOICE_PAGE_SIZE = 8;
/** Telegram button labels are short. */
export const MAX_BUTTON_LABEL = 40;
export const MORE_LABEL = "More…";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PICK = new RegExp(`^tc:(${UUID}):(\\d{1,3})$`);
const MORE = new RegExp(`^tm:(${UUID}):(\\d{1,3})$`);

/**
 * Telegram allows 64 bytes of callback data, and two uuids don't fit: a treasury button carries the
 * choice's id and the treasury's position in the stored list ("tc:" + uuid + ":" + 1 to 3 digits, at most 43).
 */
export const pickData = (choiceId: string, position: number): string => `tc:${choiceId}:${position}`;
export const moreData = (choiceId: string, offset: number): string => `tm:${choiceId}:${offset}`;

export function parsePickData(data: string): { choiceId: string; position: number } | null {
  const match = PICK.exec(data);
  return match ? { choiceId: match[1], position: Number(match[2]) } : null;
}

export function parseMoreData(data: string): { choiceId: string; offset: number } | null {
  const match = MORE.exec(data);
  return match ? { choiceId: match[1], offset: Number(match[2]) } : null;
}

export type ChoiceTreasury = { id: string; label: string; address: string; network: SolanaNetwork };

const clip = (name: string, room: number): string => (name.length <= room ? name : `${name.slice(0, Math.max(1, room - 1))}…`);

/**
 * One label per treasury, always distinct: the name alone when it is unique; when names repeat, the name
 * plus its short address, plus the network when the repeats are on both networks (the same address can be
 * watched on both). Only the name is ever cut to fit, never the part that tells them apart; the full
 * address is the last resort when even the short ones collide.
 */
export function choiceLabels(treasuries: readonly ChoiceTreasury[]): string[] {
  const bothNetworks = (t: ChoiceTreasury) => new Set(treasuries.filter((o) => o.label === t.label).map((o) => o.network)).size > 1;
  /** tier 0: the name; 1: and the short address; 2: and always the network; 3: and the full address. */
  const render = (tiers: readonly number[]): string[] =>
    treasuries.map((t, i) => {
      if (tiers[i] === 0) return clip(t.label, MAX_BUTTON_LABEL);
      const address = tiers[i] >= 3 ? t.address : shortenAddress(t.address);
      const suffix = ` (${address}${tiers[i] >= 2 || bothNetworks(t) ? ` · ${t.network}` : ""})`;
      return clip(t.label, MAX_BUTTON_LABEL - suffix.length) + suffix;
    });
  let tiers = treasuries.map(() => 0);
  let labels = render(tiers);
  // Whatever still reads the same as another gets more of its identity, until nothing does (three rounds at most).
  for (let round = 0; round < 3; round += 1) {
    const same = labels.map((label) => labels.filter((l) => l === label).length > 1);
    if (!same.includes(true)) break;
    tiers = tiers.map((tier, i) => (same[i] ? tier + 1 : tier));
    labels = render(tiers);
  }
  return labels;
}

/** The buttons of one page: up to a page of treasuries from `offset`, then "More…" when there are more. */
export function choicePage(choiceId: string, treasuries: readonly ChoiceTreasury[], offset: number): { label: string; data: string }[] {
  const labels = choiceLabels(treasuries);
  const page = treasuries.slice(offset, offset + CHOICE_PAGE_SIZE).map((_, i) => ({ label: labels[offset + i], data: pickData(choiceId, offset + i) }));
  const next = offset + CHOICE_PAGE_SIZE;
  return next < treasuries.length ? [...page, { label: MORE_LABEL, data: moreData(choiceId, next) }] : page;
}
