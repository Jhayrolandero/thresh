"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { watchHref } from "@/features/agent/domain/onboarding";
import { checkEditRights, ensureServerOwner, readServerSession, resolveWatchOwner } from "@/features/auth/application/server-auth";
import { recordAfterResponse } from "@/features/ops/application/server-activity";
import { MAX_DETAIL } from "@/features/ops/domain/activity";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";
import { WATCHABLE_KINDS } from "@/features/treasury/domain/watched-treasury";

import type { CompileResult } from "../application/compile-rule";
import { RuleInputError, addRule, deleteRule, setRuleEnabled, startWatching } from "../application/manage-rules";
import { compileRuleFor, recordWatcher, ruleGuardDeps, ruleRepositories } from "../application/server-rules";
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

/**
 * "Watch this treasury" / "Start watching with N rules": save the treasury and the ticked rules, then
 * go to its page. Watching is open to anyone (user, 2026-12-05) and is recorded for the visitor (wallet, or guest; user, 2026-12-06); adding rules is a change, so rules
 * need a member wallet. The page's kind and multisig are only a claim: the server saves the treasury
 * as a Squads vault only when that link holds on chain (resolveWatchOwner).
 */
export async function startWatchingAction(input: unknown): Promise<ActionResult<{ href: string }>> {
  const parsed = target
    .extend({ kind: z.enum(WATCHABLE_KINDS), multisigAddress: address.nullable(), rules: z.array(ruleInput).max(10) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "That treasury or one of its rules is not valid." };
  const claim = parsed.data.kind === "squads_vault" ? parsed.data.multisigAddress : null;
  const owner = await resolveWatchOwner(parsed.data, claim);
  if (parsed.data.rules.length > 0) {
    const allowed = await checkEditRights(parsed.data, owner);
    if (!allowed.ok) return allowed;
  }
  let added: Awaited<ReturnType<typeof startWatching>>["added"];
  try {
    const started = await startWatching(ruleGuardDeps(), { ...parsed.data, ...owner });
    added = started.added;
    // The treasury row is shared; who watches it is the visitor's own row (a guest gets their cookie here, the first time).
    const watcher = await ensureServerOwner();
    if (watcher) await recordWatcher(started.treasury.id, watcher);
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  // Watching is open to anyone: only a logged-in wallet is a person the log can name.
  const wallet = (await readServerSession())?.wallet ?? null;
  if (wallet) {
    // One write for the watch and its rules, after the response.
    recordAfterResponse([
      { action: "watch", wallet, treasury: parsed.data },
      ...added.map((rule) => ({ action: "rule_add" as const, wallet, treasury: parsed.data, detail: rule.text.slice(0, MAX_DETAIL) })),
    ]);
  }
  return { ok: true, data: { href: watchHref(parsed.data) } };
}

/** "+ Add a rule": Thresh compiles the member's words into a check to confirm (nothing is saved). */
export async function compileRuleAction(input: unknown): Promise<ActionResult<CompileResult>> {
  const parsed = target.extend({ text: ruleText }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Describe the rule in a few words (up to 500 characters)." };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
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
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  let added: Awaited<ReturnType<typeof addRule>>;
  try {
    added = await addRule(ruleGuardDeps(), parsed.data, { text: parsed.data.text, check: parsed.data.check, addedBy: "you" });
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  recordAfterResponse({ action: "rule_add", wallet: allowed.wallet, treasury: parsed.data, detail: added.text.slice(0, MAX_DETAIL) });
  return { ok: true, data: null };
}

export async function setRuleEnabledAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = target.extend({ id: z.uuid(), enabled: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That rule is not valid." };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  let changed: Awaited<ReturnType<typeof setRuleEnabled>>;
  try {
    changed = await setRuleEnabled(ruleGuardDeps(), parsed.data, parsed.data.id, parsed.data.enabled);
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  recordAfterResponse({ action: parsed.data.enabled ? "rule_resume" : "rule_pause", wallet: allowed.wallet, treasury: parsed.data, detail: changed.text.slice(0, MAX_DETAIL) });
  return { ok: true, data: null };
}

export async function deleteRuleAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = target.extend({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That rule is not valid." };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  try {
    await deleteRule(ruleRepositories(), parsed.data, parsed.data.id);
  } catch (error) {
    return failure(error, SAVE_FAILED);
  }
  refreshPages();
  recordAfterResponse({ action: "rule_delete", wallet: allowed.wallet, treasury: parsed.data });
  return { ok: true, data: null };
}
