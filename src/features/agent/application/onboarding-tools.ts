import { tool } from "ai";
import { z } from "zod";

import { COMPILE_RULE_DESCRIPTION, compileRuleInput } from "@/features/rules/application/compile-rule";
import { SOLANA_NETWORKS, type AccountInspection } from "@/features/treasury/domain/solana-account";

import { DEVNET_HOLDINGS_LINE } from "../domain/onboarding-copy";
import { RULE_CHANGES } from "../domain/proposed-action";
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
      description: COMPILE_RULE_DESCRIPTION,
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
        "The rules of the watched treasury at an address the user wrote (its vault or its Squads multisig), each with id, status now (broken, close, ok, unknown, off) and its reading. Call it when the user asks about their rules or asks you to draft a vote (a fix) for a broken rule.",
      inputSchema: z.object({ address: addressInput }),
      execute: ({ address }) => safely(() => session.listRules(address)),
    }),

    draft_vote: tool({
      description:
        "Drafts a Squads vote for one broken rule: a proposal members vote on in Squads, with the reason as a memo. On devnet it is a stand-in SOL transfer out of the vault; on mainnet a Jupiter swap inside the vault (money stays in the Squad; approving it trades real funds), or memo-only when no swap fits. Thresh can't approve or execute it. Call it only when the user asked for a vote, once, with an id list_rules returned in this turn. It refuses where Thresh isn't a propose-only member of the Squads, or for a rule that isn't broken; it returns the open vote instead of a second one." +
        (session.proposing ? PROPOSE_ONLY : ""),
      inputSchema: z.object({ ruleId: z.string().describe("A rule id from list_rules in this turn.") }),
      execute: ({ ruleId }) => safely(() => session.draftVote(ruleId)),
    }),
  };
}

/** Group chat only: pause, resume or delete a rule. Proposes; an admin's Save does it. */
function changeRuleTools(session: OnboardingSession) {
  return {
    change_rule: tool({
      description:
        "Proposes pausing, resuming or deleting one rule of the treasury. Call it only when a member asked for that, once per rule, with an id list_rules returned in this turn (call list_rules first; if it is unclear which rule they mean, ask instead of calling this)." + PROPOSE_ONLY,
      inputSchema: z.object({
        ruleId: z.string().describe("A rule id from list_rules in this turn."),
        change: z.enum(RULE_CHANGES).describe('"pause" turns a rule off, "resume" turns it back on, "delete" removes it.'),
      }),
      execute: ({ ruleId, change }) => safely(() => session.changeRule(ruleId, change)),
    }),
  };
}
