/** The operator page's sections, in page order, grouped as the operator sidebar lists them. The ids are the anchors on the page. */
export type AdminNavId = "users" | "activity" | "watch" | "alerts" | "telegram" | "drafts" | "ai-models" | "proposers" | "coingecko-key" | "helius" | "setup";

export const ADMIN_NAV_GROUPS: readonly { label: string; items: readonly { id: AdminNavId; label: string }[] }[] = [
  {
    label: "People",
    items: [
      { id: "users", label: "Users" },
      { id: "activity", label: "Recent activity" },
    ],
  },
  {
    label: "Running",
    items: [
      { id: "watch", label: "Watch loop" },
      { id: "alerts", label: "Alerts to Telegram" },
      { id: "telegram", label: "Telegram" },
      { id: "drafts", label: "Vote drafts" },
    ],
  },
  {
    label: "Config",
    items: [
      { id: "ai-models", label: "AI models" },
      { id: "proposers", label: "Proposer wallets" },
      { id: "coingecko-key", label: "CoinGecko key" },
      { id: "helius", label: "Helius" },
      { id: "setup", label: "Setup" },
    ],
  },
];

/**
 * The section being read: the last one whose top edge has reached `line` (px from the viewport top).
 * Before any has, the first one; at the very bottom of the page, the last one (short final sections never reach the line).
 */
export function pickActiveId<T extends string>(tops: readonly { id: T; top: number }[], line: number, atBottom = false): T | null {
  if (tops.length === 0) return null;
  if (atBottom) return tops[tops.length - 1].id;
  let active = tops[0].id;
  for (const t of tops) if (t.top <= line) active = t.id;
  return active;
}
