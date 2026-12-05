import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import { listRulesAt } from "@/features/vote-drafts/application/server-vote-drafts";
import { watchedTreasuriesAt } from "@/features/rules/application/server-rules";
import { getServerAlerts } from "@/features/watch/application/server-alerts";
import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { readChatContext, type ContextReaders } from "../application/side-chat-context";

/** Builds the GET handler of /api/side-chat/context: the numbers behind "I see what you see" and the @ menu's lists. Injected readers keep it testable. */
export function createSideChatContextHandler({ readers, now = Date.now }: { readers: () => ContextReaders; now?: () => number }) {
  return async function GET(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const address = url.searchParams.get("address") ?? "";
    if (!isSolanaAddress(address)) return Response.json({ error: "Not a treasury address." }, { status: 400 });
    const target = { address, network: parseNetwork(url.searchParams.get("network") ?? undefined) };
    return Response.json(await readChatContext(readers(), target, now()), { headers: { "Cache-Control": "no-store" } });
  };
}

/** The real reads: the dashboard's cached sources (CoinGecko), the rules as list_rules reads them, the Alerts tab's feed. */
export function createServerContextReaders(): ContextReaders {
  return {
    holdings: (target) => getCachedSources(target.address, target.network).holdings,
    rules: async (target) => {
      const watched = await watchedTreasuriesAt(target.address);
      if (!watched.some((t) => t.network === target.network)) return null;
      return (await listRulesAt(target.address)).filter((rule) => rule.treasury.network === target.network);
    },
    alerts: async (target) => {
      const feed = await getServerAlerts(target);
      return feed.status === "ok" ? feed.alerts : null;
    },
    transfers: async (target) => {
      const window = getCachedSources(target.address, target.network).transfers;
      return window ? (await window).transfers : null;
    },
  };
}

export const sideChatContextHandler = createSideChatContextHandler({ readers: createServerContextReaders });
