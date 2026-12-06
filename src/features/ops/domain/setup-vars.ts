import { PROVIDER_IDS } from "@/features/agent/domain/ai-config";

/**
 * Every variable in .env.example, plus ADMIN_WALLETS, in that file's order (a spec keeps the two in
 * step). The Setup section shows each as set or not set: a value never leaves this module.
 */
export const SETUP_VARS = [
  "COIN_GECKO_KEY",
  "SOLANA_RPC_URL",
  "SOLANA_DEVNET_RPC_URL",
  "HELIUS_API_KEY",
  "HELIUS_PROJECT_ID",
  "THRESH_PROPOSER_SECRET",
  "THRESH_MAINNET_PROPOSER_SECRET",
  "DEMO_SQUADS_MULTISIG",
  "SQUADS_DRAFT_DESTINATION",
  "SESSION_SECRET",
  "ADMIN_WALLETS",
  "E2E_SQUAD_MULTISIG",
  "DATABASE_URL",
  "DATABASE_HTTP_ENDPOINT",
  "AI_PROXY_BASE_URL",
  "AI_PROXY_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENROUTER_API_KEY",
  "AI_MODEL_AGENT",
  "AI_MODEL_FAST",
  "CRON_SECRET",
  "APP_BASE_URL",
  "WATCH_INTERVAL_MS",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_BOT_USERNAME",
  "TELEGRAM_MINIAPP_URL",
  "DEV_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "TELEGRAM_POLL_FORWARD_URL",
  "TELEGRAM_API_ROOT",
  "TELEGRAM_RUN_QUESTION_CAP",
] as const;

export type SetupRow = { name: string; set: boolean; /** Only AI_MODEL_AGENT: which provider it points at. */ provider: string | null };

type Env = Record<string, string | undefined>;

/**
 * The provider id of AI_MODEL_AGENT ("proxy" in "proxy:gpt-6.1-sol"), and only when it is one of the
 * ids the app knows: a value in another shape is never echoed, not even in part.
 */
function agentProvider(value: string): string | null {
  const [provider, ...model] = value.split(":");
  if (model.length === 0) return null;
  return (PROVIDER_IDS as readonly string[]).includes(provider) ? provider : null;
}

/** Set or not set for each variable (blank counts as not set), never the value. */
export function describeSetup(env: Env): SetupRow[] {
  return SETUP_VARS.map((name) => {
    const value = env[name]?.trim() ?? "";
    return { name, set: value !== "", provider: name === "AI_MODEL_AGENT" && value !== "" ? agentProvider(value) : null };
  });
}
