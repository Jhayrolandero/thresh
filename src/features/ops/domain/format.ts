import { LAMPORTS_PER_SOL } from "@/features/vote-drafts/domain/draft-size";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Oct 2026" (UTC), the same on the server and in the browser. */
export function dateText(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Lamports as a SOL amount without the unit ("4.82", "0.004"): up to 9 decimals, trailing zeros dropped. */
export const solAmount = (lamports: number): string => String(Number((lamports / LAMPORTS_PER_SOL).toFixed(9)));

/** 184306 as "184,306". */
export const countText = (n: number): string => n.toLocaleString("en-US");
