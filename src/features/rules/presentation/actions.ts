"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { watchHref } from "@/features/agent/domain/onboarding";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";
import { WATCHABLE_KINDS } from "@/features/treasury/domain/watched-treasury";

import type { CompileResult } from "../application/compile-rule";
import { RuleInputError, addRule, deleteRule, setRuleEnabled, startWatching } from "../application/manage-rules";
import { compileRuleFor, ruleRepositories } from "../application/server-rules";
import { RULE_AUTHORS } from "../domain/rule";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

const address = z.string().refine(isSolanaAddress, "not a Solana address");
const target = z.object({ address, network: z.enum(SOLANA_NETWORKS) });
const ruleText = z.string().trim().min(1).max(500);
const ruleInput = z.object({ text: ruleText, check: z.unknown(), addedBy: z.enum(RULE_AUTHORS) });

const SAVE_FAILED = "Couldn't save that. Try again in a moment.";
const OFFLINE = "Thresh is offline right now, try again in a moment.";

/** Known input errors are safe to show; anything else (a driver error can carry hosts) is not. */
function failure(error: unknown, fallback: string): { ok: false; error: string } {
  return { ok: false, error: error instanceof RuleInputError ? error.message : fallback };
}

/** Everything that lists treasuries or rules (sidebar, header, strip, Rules tab) reads the database per request. */
function refreshPages() {
  revalidatePath("/", "layout");
}

/** "Start watching with N rules": save the treasury and the ticked rules, then go to its page. */
export async function startWatchingAction(input: unknown): Promise<ActionResult<{ href: string }>> {
  const parsed = target
    .extend({ kind: z.enum(WATCHABLE_KINDS), multisigAddress: address.nullable(), rules: z.array(ruleInput).max(10) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "That treasury or one of its rules is not valid." };
  try {
    await startWatching(ruleRepositories(), parsed.data);
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  return { ok: true, data: { href: watchHref(parsed.data) } };
}

/** "+ Add a rule": Thresh compiles the member's words into a check to confirm (nothing is saved). */
export async function compileRuleAction(input: unknown): Promise<ActionResult<CompileResult>> {
  const parsed = target.extend({ text: ruleText }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Describe the rule in a few words (up to 500 characters)." };
  try {
    return { ok: true, data: await compileRuleFor(parsed.data, parsed.data.text) };
  } catch {
    return { ok: false, error: OFFLINE };
  }
}

/** Saves a rule the member confirmed on the Rules tab. */
export async function addRuleAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = target.extend({ text: ruleText, check: z.unknown() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That rule is not valid." };
  try {
    await addRule(ruleRepositories(), parsed.data, { text: parsed.data.text, check: parsed.data.check, addedBy: "you" });
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  return { ok: true, data: null };
}

export async function setRuleEnabledAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = target.extend({ id: z.uuid(), enabled: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That rule is not valid." };
  try {
    await setRuleEnabled(ruleRepositories(), parsed.data, parsed.data.id, parsed.data.enabled);
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  return { ok: true, data: null };
}

export async function deleteRuleAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = target.extend({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That rule is not valid." };
  try {
    await deleteRule(ruleRepositories(), parsed.data, parsed.data.id);
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  return { ok: true, data: null };
}
