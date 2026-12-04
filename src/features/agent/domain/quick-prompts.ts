import { PYTH_OPS_VAULT } from "@/features/treasury/domain/public-treasuries";

/**
 * The chips under the composer (HFHome). A chip fills the composer with an
 * example and does not send it; Thresh answers honestly about what exists today.
 */
export type QuickPrompt = {
  id: "watch" | "rule" | "telegram" | "fix";
  label: string;
  prompt: string;
};

export const QUICK_PROMPTS: readonly QuickPrompt[] = [
  { id: "watch", label: "Watch an address", prompt: `Watch ${PYTH_OPS_VAULT} and tell me what it holds` },
  { id: "rule", label: "Set a rule", prompt: "Tell us if SOL drops 20% in a day" },
  { id: "telegram", label: "Telegram alerts", prompt: "Can you send alerts to our group's Telegram?" },
  { id: "fix", label: "Draft a fix", prompt: "When a rule breaks, can you draft a fix for our group to vote on?" },
];
