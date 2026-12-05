"use client";

import { useState, useTransition } from "react";

import type { CompileResult } from "@/features/rules/application/compile-rule";
import { addRuleAction } from "@/features/rules/presentation/actions";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { AGENT_NAME } from "../domain/onboarding";

/**
 * A rule the /rule action compiled (compile_rule), as the Rules tab's "Add a rule" shows it: what Thresh will check,
 * then Add rule saves it through the same action (members only; it says so if not). Nothing is saved until the button is pressed.
 */
export function CompiledRuleCard({ rule, treasury }: { rule: CompileResult; treasury: { address: string; network: SolanaNetwork } }) {
  const [state, setState] = useState<"idle" | "added">("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const add = (compiled: Extract<CompileResult, { status: "compiled" }>) =>
    start(async () => {
      setError(null);
      const saved = await addRuleAction({ ...treasury, text: compiled.text, check: compiled.check });
      if (saved.ok) setState("added");
      else setError(saved.error);
    });
  return (
    <section data-compile-status={rule.status} className="flex flex-col gap-2.5 rounded-[10px] border border-line-2 bg-card p-3.5">
      <span className="font-mono text-[11px] tracking-[0.06em] text-dim uppercase">New rule</span>
      <p className="font-semibold [overflow-wrap:anywhere]">“{rule.text}”</p>
      {rule.status === "compiled" ? (
        <>
          <p className="text-sm" data-preview="">
            {rule.preview}
          </p>
          {rule.note && <p className="text-[13px] text-muted-foreground">{rule.note}</p>}
          {state === "added" ? (
            <p className="text-[13px] text-muted-foreground">Added to this treasury&apos;s rules.</p>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => add(rule)}
                className="inline-flex h-[30px] cursor-pointer items-center rounded-md border border-primary bg-primary px-3 text-[13px] font-semibold text-primary-foreground outline-none transition-colors hover:border-[#ff7347] hover:bg-[#ff7347] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-70"
              >
                {pending ? "Adding…" : "Add rule"}
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground" data-reason="">
          {AGENT_NAME} can&apos;t check this: {rule.reason}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-muted-foreground">
          {error}
        </p>
      )}
    </section>
  );
}
