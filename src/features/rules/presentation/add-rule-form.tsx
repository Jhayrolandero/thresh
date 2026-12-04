"use client";

import { useState, useTransition } from "react";

import { AGENT_NAME } from "@/features/agent/domain/onboarding";
import { cn } from "@/lib/utils";

import type { CompileResult } from "../application/compile-rule";
import type { Check } from "../domain/check";
import type { ActionResult } from "./actions";
import { BTN_DEFAULT, BTN_PRIMARY } from "./buttons";

const EXAMPLE = 'e.g. "tell us if SOL drops 15% in a day"';

/**
 * "+ Add a rule": the member describes it in their own words, Thresh shows
 * "I'll check that …" (written from the compiled check), and Save stores it.
 * A rule Thresh can't check says why and is never saved.
 */
export function AddRuleForm({
  compile,
  save,
  onClose,
}: {
  compile: (text: string) => Promise<ActionResult<CompileResult>>;
  save: (text: string, check: Check) => Promise<ActionResult<null>>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<CompileResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const check = () =>
    start(async () => {
      setError(null);
      const answer = await compile(text);
      if (answer.ok) setResult(answer.data);
      else setError(answer.error);
    });

  const confirm = (compiled: Extract<CompileResult, { status: "compiled" }>) =>
    start(async () => {
      setError(null);
      const saved = await save(compiled.text, compiled.check);
      if (!saved.ok) {
        setError(saved.error);
        return;
      }
      setText("");
      setResult(null);
      onClose();
    });

  return (
    <section className="flex flex-col gap-3 rounded-[10px] border border-input bg-card p-4" aria-label="Add a rule" data-add-rule="">
      {!result ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) check();
          }}
        >
          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-muted-foreground">
            Describe the rule in your own words
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={EXAMPLE}
              rows={2}
              maxLength={500}
              autoFocus
              className="resize-none rounded-md border border-input bg-background px-3 py-2 text-[15px] text-foreground placeholder:text-dim focus-visible:border-ring focus-visible:outline-none"
            />
          </label>
          <div className="flex gap-2">
            <button type="submit" className={BTN_PRIMARY} disabled={pending || !text.trim()}>
              {pending ? `${AGENT_NAME} is reading it…` : "Check this rule"}
            </button>
            <button type="button" className={BTN_DEFAULT} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3" data-compile-status={result.status}>
          <p className="font-semibold">“{result.text}”</p>
          {result.status === "compiled" ? (
            <>
              <p className="text-[15px]" data-preview="">
                {result.preview}
              </p>
              {result.note && <p className="text-[13px] text-muted-foreground">{result.note}</p>}
            </>
          ) : (
            <p className={cn("text-[15px]", "text-muted-foreground")} data-reason="">
              {AGENT_NAME} can&apos;t check this: {result.reason}
            </p>
          )}
          <div className="flex gap-2">
            {result.status === "compiled" && (
              <button type="button" className={BTN_PRIMARY} disabled={pending} onClick={() => confirm(result)}>
                {pending ? "Saving…" : "Save"}
              </button>
            )}
            <button type="button" className={BTN_DEFAULT} disabled={pending} onClick={() => setResult(null)}>
              Edit
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-muted-foreground">
          {error}
        </p>
      )}
    </section>
  );
}
