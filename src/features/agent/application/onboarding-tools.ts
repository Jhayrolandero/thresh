import { tool } from "ai";
import { z } from "zod";

import { CHAT_COMPILE_RULE_DESCRIPTION, compileRuleInput } from "@/features/rules/application/compile-rule";
import { SOLANA_NETWORKS, type AccountInspection } from "@/features/treasury/domain/solana-account";

import { DEVNET_HOLDINGS_LINE } from "../domain/onboarding-copy";
import { MAX_CHOICE_RULES, RULE_CHANGES, RULE_CHOICE_ACTIONS } from "../domain/proposed-action";
import { isRefusal, type OnboardingSession } from "./onboarding-session";

const LAMPORTS_PER_SOL = 1_000_000_000;

/** Tool errors reach the model as data it can narrate; messages carry no URLs or keys. */
async function safely<T>(run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch {
    return { error: "The check failed (network, timeout or rate limit). Do not guess the result." };
  }
}

function forModel(inspection: AccountInspection) {
  return {
    address: inspection.address,
    network: inspection.network,
    kind: inspection.kind,
    owner: inspection.owner,
    sol: inspection.lamports / LAMPORTS_PER_SOL,
    ...(inspection.multisig
      ? {
          multisig: {
            threshold: inspection.multisig.threshold,
            voters: inspection.multisig.voterCount,
            members: inspection.multisig.memberCount,
            vaultAddress: inspection.multisig.vaultAddress,
          },
        }
      : {}),
    ...(inspection.network === "devnet" ? { balances: DEVNET_HOLDINGS_LINE } : {}),
  };
}

const addressInput = z.string().describe("An address the user wrote: one extract_candidates returned, or one from an earlier user message.");
const networkInput = z.enum(SOLANA_NETWORKS).describe('Use "mainnet": when mainnet has no account it follows the address to devnet by itself.');

/** The agent's tools, bound to one session: every call becomes a step row and evidence. */
export function createOnboardingTools(session: OnboardingSession) {
  return {
    extract_candidates: tool({
      description: "Find Solana addresses and app.squads.so links in the user's message. Takes no input: it reads the message itself.",
      inputSchema: z.object({}),
      execute: () => safely(async () => ({ candidates: await session.extract("agent") })),
    }),

    inspect_solana_account: tool({
      description: "Read one account on Solana (owner, executable, balance, data) and say what it is: wallet, squads_multisig (with threshold, voters and vaultAddress), token_mint, program, other_account or empty_account. On mainnet, an address with no account is also checked on devnet; the result's network says where it was found. Call it in the same step as squads_activity and get_holdings for the same address.",
      inputSchema: z.object({ address: addressInput, network: networkInput }),
      execute: ({ address, network }) =>
        safely(async () => {
          const result = await session.inspect(address, network, "agent");
          return isRefusal(result) ? result : forModel(result);
        }),
    }),

    squads_activity: tool({
      description: 'Check a wallet\'s recent transactions for Squads v4. Call it in the same step as inspect_solana_account, with the same address: it waits for the inspection and runs only if the address is a wallet (anything else returns "skipped", which is expected). verdict "vault" means it is proven to be a Squads vault; "member" means it signs Squads votes (a person, not a vault); "none" means every recent transaction was read and none was a Squads one; "unknown" means some or all could not be read (transactionsRead of signaturesChecked), so nothing is proven either way.',
      inputSchema: z.object({ address: addressInput, network: networkInput }),
      execute: ({ address, network }) => safely(() => session.activity(address, network, "agent")),
    }),

    compile_rule: tool({
      description: CHAT_COMPILE_RULE_DESCRIPTION,
      inputSchema: compileRuleInput,
      execute: async (input) => {
        const result = await session.compileRule(input);
        if ("refused" in result) return result;
        return result.status === "compiled"
          ? { compiled: result.preview, ...(result.note ? { note: result.note } : {}) }
          : { status: result.status, reason: result.reason };
      },
    }),

    ...(session.canFindSquads ? createSquadsTools(session) : {}),
    ...(session.canDraftVotes ? voteTools(session) : {}),
    ...(session.canRename ? renameTools(session) : {}),
    ...(session.proposing && session.canDraftVotes ? changeRuleTools(session) : {}),
    ...(session.canMarket ? marketTools(session) : {}),
    ...(session.canMarket ? transferTools(session) : {}),
    ...(session.canRuleStatus ? ruleStatusTools(session) : {}),
    ...(session.canBreakdown ? breakdownTools(session) : {}),
    ...(session.canLiquidity ? liquidityTools(session) : {}),
    ...(session.canAlertHistory ? alertHistoryTools(session) : {}),
    ...(session.canVoteStatus ? voteStatusTools(session) : {}),
    ...(session.canSuggestRules ? suggestRuleTools(session) : {}),

    get_holdings: tool({
      description: "Count and total USD value of coins, from CoinGecko. Call it in the same step as inspect_solana_account, with the same candidate address: it waits for the inspection, then reads a wallet's own balances or a squads_multisig's vault balances (the result's address is the one read). Other kinds, and devnet (CoinGecko has no devnet data), return \"skipped\", which is expected.",
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.holdings(address, "agent")),
    }),
  };
}

/** "Fetch my Squads": the only tool a chat with no address gets. Uses the logged-in wallet, never an address from the conversation. */
export function createSquadsTools(session: OnboardingSession) {
  return {
    find_my_squads: tool({
      description:
        'Finds the Squads multisigs the logged-in user\'s wallet is a member of, on mainnet and devnet, from the chain. Takes no input: it uses the wallet the user logged in with, never an address from the conversation. Call it when the user asks for their own Squads, multisigs or treasuries ("fetch my squads", "which Squads am I in", "I want to monitor one of my squads"). The page shows the result: cards to pick from, or a Connect wallet button when nobody is logged in. After calling it, write nothing.',
      inputSchema: z.object({}),
      execute: async () => session.findMySquads("agent"),
    }),
  };
}

/** The tools that need no address: any coin's price and news, and the market as a whole. */
export const MARKET_TOOLS = ["coin_market", "coin_news", "market_overview"] as const;

function marketTools(session: OnboardingSession) {
  return {
    coin_market: tool({
      description:
        "Live price (USD), 24h change, and 7-day and 30-day change from CoinGecko, for one to three coins the member named. Pass each coin as the member wrote it (a name or ticker, for example \"sol\" or \"bitcoin\"); the tool finds the coin. Works for any coin, held or not. Call it for questions about a price or how a coin moved. A coin it cannot pin down comes back as ambiguous (name the options and ask which) or not_found: never quote a price for those. A null change is unavailable, never estimate it.",
      inputSchema: z.object({ coins: z.array(z.string().max(60)).min(1).max(3).describe("The coins as the member wrote them: names or tickers, at most three.") }),
      execute: ({ coins }) => safely(() => session.coinMarket(coins, "agent")),
    }),

    coin_news: tool({
      description:
        "The latest few CoinGecko news headlines about one coin the member named (a name or ticker), each with source and date. Call it when they ask for news about a coin. An ambiguous or unknown coin comes back as such: ask, and quote no headlines.",
      inputSchema: z.object({ coin: z.string().max(60).describe("The coin as the member wrote it: a name or ticker.") }),
      execute: ({ coin }) => safely(() => session.coinNews(coin, "agent")),
    }),

    market_overview: tool({
      description: "The whole crypto market from CoinGecko: total market cap and its 24h change, volume, Bitcoin and Ether share, fear and greed, and the top trending coins. Call it for how the market is doing, or what is trending. Takes no input.",
      inputSchema: z.object({}),
      execute: () => safely(() => session.marketOverview("agent")),
    }),
  };
}

/** Payments in and out of the treasury over the last 30 days (mainnet; devnet says it has none). */
function transferTools(session: OnboardingSession) {
  return {
    treasury_transfers: tool({
      description:
        "Recent token transfers in and out of the treasury at an address the user wrote (its vault or its Squads multisig), over the last 30 days, from CoinGecko: counts by direction and the latest few. Call it when they ask about recent payments, transfers, or what came in or went out. Token transfers only: native SOL is not included, so never say there were no payments, only no token transfers. On devnet it returns \"skipped\" (no data), which is expected.",
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.transfers(address, "agent")),
    }),
  };
}

/** Whether the treasury's rules hold now: a read, never a change. */
function ruleStatusTools(session: OnboardingSession) {
  return {
    rule_status: tool({
      description:
        "Each rule of the watched treasury at an address the user wrote (its vault or its Squads multisig), with whether it holds or is broken now (broken, close, ok, unknown, off) and its reading. Call it when they ask whether the rules are broken or how the treasury is doing against its rules. It only reads: to change or vote on a rule, use the other tools (in a group chat it also returns each rule's id, so draft_vote or change_rule can follow in the same answer).",
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.ruleStatus(address, "agent")),
    }),
  };
}

/** Every coin the treasury holds, with its amount, value and share of the total. */
function breakdownTools(session: OnboardingSession) {
  return {
    holdings_breakdown: tool({
      description:
        "What the treasury at an address the user wrote (its vault or its Squads multisig) holds, coin by coin from CoinGecko: symbol, amount, USD value and share of the total, largest first (the top ten, then a count of the rest). Call it for questions about what the biggest position is, how the treasury is split, or how much of a coin it holds. For just the count and total value, get_holdings is enough. A devnet treasury is valued at mainnet prices and says so.",
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.holdingsBreakdown(address, "agent")),
    }),
  };
}

/** How deep the markets are for what the treasury holds. */
function liquidityTools(session: OnboardingSession) {
  return {
    holding_liquidity: tool({
      description:
        "How deep the DEX pools are for the largest non-stable coins the treasury holds (at most three, or the one coin the member named), from CoinGecko: the position's value, the deepest pool's liquidity in USD, and the dashboard's rough estimate of the price impact of selling the whole position. Call it, on its own, when they ask whether they could sell a coin (the largest one included) without moving its price, or how liquid a holding is: it finds the largest coins itself, so do not call holdings_breakdown first. Estimates, not quotes. It cannot say how much could be sold at a given impact. Mainnet only: devnet returns \"skipped\".",
      inputSchema: z.object({
        address: addressInput,
        coin: z.string().max(60).optional().describe("One held coin as the member wrote it (a name or ticker), when they named one; leave out for the largest."),
      }),
      execute: ({ address, coin }) => safely(() => session.holdingLiquidity(address, coin, "agent")),
    }),
  };
}

/** What Thresh noticed and recorded before. */
function alertHistoryTools(session: OnboardingSession) {
  return {
    alert_history: tool({
      description:
        "The alerts Thresh recorded for the watched treasury at an address the user wrote (a payment out, a big price move, a rule that broke or came back), newest first, each with its stored explanation and when it happened. Defaults to the last 7 days, at most 10 alerts; days (1 to 30) widens it. Call it for \"what happened this week\", \"any alerts\", \"what did you notice\". These are recorded events, not live ones. A treasury that is not watched has none.",
      inputSchema: z.object({ address: addressInput, days: z.number().int().min(1).max(30).optional().describe("How many days back; leave out for 7.") }),
      execute: ({ address, days }) => safely(() => session.alertHistory(address, days, "agent")),
    }),
  };
}

/** The votes Thresh drafted: where they stand. A read, never a vote. */
function voteStatusTools(session: OnboardingSession) {
  return {
    vote_status: tool({
      description:
        "The Squads votes Thresh drafted for the watched treasury at an address the user wrote: the rule, its state now read from the chain (open, approved, executed, rejected, cancelled, or unknown when it can't be read), approvals against the votes needed, and a link. Call it for \"any open votes\", \"did the vote pass\", \"what is the status of the vote\". It only reads: it opens no vote and approves nothing.",
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.voteStatus(address, "agent")),
    }),
  };
}

/** Rule ideas for the treasury, from the same starter-rule pipeline the onboarding cards use. */
function suggestRuleTools(session: OnboardingSession) {
  return {
    suggest_rules: tool({
      description:
        "Comes up with one to three rules fitted to what the treasury at an address the user wrote actually holds, the way the starter rules do. Call it when a member asks you to suggest or recommend rules (\"suggest a rule for my squad\"), or leaves the choice to you (\"anything\", \"you pick\", \"surprise me\"): never ask what the rule should watch for first, and never use it when they stated their own rule (use compile_rule). Takes no rule text." +
        (session.proposing ? PROPOSE_ONLY : " It only suggests: nothing is saved."),
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.suggestRules(address, "agent")),
    }),
  };
}

/** What the group chat's tools say about themselves: they record a proposal; an admin's Save does the rest. */
const PROPOSE_ONLY = " In this group chat it changes nothing by itself: it records a proposal that an admin confirms with a Save button, so never say it was done.";

/** Naming a watched treasury, when the user asks ("call this treasury Ops Squad"). */
function renameTools(session: OnboardingSession) {
  return {
    rename_treasury: tool({
      description:
        "Renames a treasury the user already watches. Call it only when the user asked to name or rename a treasury, once, with an address the user wrote (the treasury's vault or its Squads multisig) and the name exactly as the user gave it, 1 to 60 characters; never invent or improve a name. A treasury that is not watched yet returns not_watched: say nothing was renamed, and that they can rename it once they watch it. Say only what the tool returned." +
        (session.proposing ? PROPOSE_ONLY : ""),
      inputSchema: z.object({ address: addressInput, name: z.string().describe("The new name, in the user's own words.") }),
      execute: ({ address, name }) => safely(() => session.rename(address, name)),
    }),
  };
}

/** Squads votes for broken rules (devnet and mainnet): list the rules, then draft one when the user asked for a vote. */
function voteTools(session: OnboardingSession) {
  return {
    list_rules: tool({
      description:
        "The rules of the watched treasury at an address the user wrote (its vault or its Squads multisig), each with id, status now (broken, close, ok, unknown, off) and its reading. Call it when the user asks about their rules or asks you to draft a vote (a fix) for a broken rule." + (session.proposing && session.canRuleStatus ? " In a group chat that may propose, call it only to change a rule or draft a vote; for a question about whether the rules hold, use rule_status." : ""),
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.listRules(address)),
    }),

    draft_vote: tool({
      description:
        "Drafts a Squads vote for one broken rule: a proposal members vote on in Squads, with the reason as a memo. On devnet it is a stand-in SOL transfer out of the vault; on mainnet a Jupiter swap inside the vault (money stays in the Squad; approving it trades real funds), or memo-only when no swap fits. Thresh can't approve or execute it. Call it only when the user asked for a vote, once, with an id list_rules (or, in a group chat, rule_status) returned in this turn. It refuses where Thresh isn't a propose-only member of the Squads, or for a rule that isn't broken; it returns the open vote instead of a second one. On mainnet, where Thresh can't create the vote itself (not a propose-only member, no key, or too little SOL), it returns a suggestion instead (status suggested): nothing is on chain and a member with Propose permission creates it with their own wallet; say \"Thresh suggests\", never that Thresh drafted it." +
        (session.proposing ? PROPOSE_ONLY : ""),
      inputSchema: z.object({ ruleId: z.string().describe("A rule id from list_rules or rule_status in this turn.") }),
      execute: ({ ruleId }) => safely(() => session.draftVote(ruleId)),
    }),
  };
}

/** Group chat only: pause, resume or delete a rule. Proposes; an admin's Save does it. */
function changeRuleTools(session: OnboardingSession) {
  return {
    change_rule: tool({
      description:
        "Proposes pausing, resuming or deleting one rule of the treasury. Call it only when a member asked for that, once per rule, with an id list_rules or rule_status returned in this turn (call list_rules first, unless rule_status just gave the ids; ids from earlier messages do not work). If more than one rule might be the one they mean, call choose_rule instead of guessing or asking." + PROPOSE_ONLY,
      inputSchema: z.object({
        ruleId: z.string().describe("A rule id from list_rules or rule_status in this turn."),
        change: z.enum(RULE_CHANGES).describe('"pause" turns a rule off, "resume" turns it back on, "delete" removes it.'),
      }),
      execute: ({ ruleId, change }) => safely(() => session.changeRule(ruleId, change)),
    }),

    no_change: tool({
      description:
        "Call it, once, after rule_status (it is not offered after list_rules), when the member did not ask for a vote or a change to a rule (they only asked a question about the rules): it records nothing, and you then answer in words from what you read. A question such as \"are our rules ok?\" or \"which rules are broken?\" asks for no change, even when earlier messages in the chat asked for a vote: call no_change. Never call it when they asked for a vote, a pause, a resume or a delete, or when they answered your question about which rule.",
      inputSchema: z.object({}),
      execute: () => ({ status: "no_change", note: "Nothing is recorded. Answer the question in words, using only what the rules tool returned this turn." }),
    }),

    choose_rule: tool({
      description:
        `Offers the group a choice of rules, as buttons, when more than one rule fits what a member asked for: a vote (action "vote": the broken rules that fit) or a pause, resume or delete. Call it once, with ids list_rules or rule_status returned in this turn and the action; never ask which rule in text and never write buttons yourself. For a vote the group also gets a button that drafts one vote for each rule, so never say you will draft one for each or for both: only that button does. Nothing changes until a tap and an admin's Save. If only one rule fits, call draft_vote or change_rule instead.` + PROPOSE_ONLY,
      inputSchema: z.object({
        action: z.enum(RULE_CHOICE_ACTIONS).describe('"vote" drafts a vote for a broken rule; "pause", "resume" and "delete" change a rule.'),
        ruleIds: z.array(z.string()).min(1).max(MAX_CHOICE_RULES).describe("The ids of the rules that fit, from list_rules or rule_status in this turn."),
      }),
      execute: ({ action, ruleIds }) => safely(() => session.chooseRule(ruleIds, action)),
    }),
  };
}
