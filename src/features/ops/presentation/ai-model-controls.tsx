"use client";

import { useState } from "react";

import { PROVIDER_IDS } from "@/features/agent/domain/ai-config";
import { MAX_MODEL_ID_LENGTH, MODEL_SUGGESTIONS, isProviderId } from "@/features/agent/domain/model-settings";

import type { AiModelRoleView, AiProviderView } from "../application/ai-models-view";
import { resetAiModelAction, saveAiModelAction, testAiModelAction } from "./actions";
import { Result, useRunner } from "./admin-controls";
import { CTA_BUTTON, ROW_BUTTON } from "./parts";

const FIELD = "h-9 border border-border bg-card px-2.5 text-[13px] text-foreground outline-none focus:border-line-2 disabled:opacity-50";

/** One role's controls: provider, model (with suggestions), Save, Reset to .env and Test. Only the server decides what is allowed. */
export function AiModelControls({ role, providers }: { role: AiModelRoleView; providers: AiProviderView[] }) {
  const [provider, setProvider] = useState(role.provider);
  const [model, setModel] = useState(role.model);
  const save = useRunner();
  const reset = useRunner();
  const test = useRunner();
  const busy = save.pending || reset.pending || test.pending;
  const listId = `ai-model-suggestions-${role.role}`;
  const suggestions = isProviderId(provider) ? MODEL_SUGGESTIONS[provider] : [];
  const choice = { role: role.role, provider, model };
  const resultOf = test.result ?? save.result ?? reset.result;

  return (
    <div className="flex flex-col gap-2" data-ai-role-controls={role.role}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`ai-provider-${role.role}`}>
          Provider for {role.title}
        </label>
        <select id={`ai-provider-${role.role}`} value={provider} onChange={(e) => setProvider(e.target.value)} disabled={busy} className={FIELD}>
          {provider === "" && <option value="">Choose a provider</option>}
          {PROVIDER_IDS.map((id) => {
            const info = providers.find((p) => p.id === id);
            return (
              <option key={id} value={id} disabled={!info?.registered}>
                {info?.registered ? id : `${id} (needs ${info?.needs.join(" and ")})`}
              </option>
            );
          })}
        </select>
        <label className="sr-only" htmlFor={`ai-model-${role.role}`}>
          Model for {role.title}
        </label>
        <input
          id={`ai-model-${role.role}`}
          list={listId}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          maxLength={MAX_MODEL_ID_LENGTH}
          placeholder="model id"
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          className={`${FIELD} w-72 max-w-full font-mono text-[12.5px]`}
        />
        <datalist id={listId}>
          {suggestions.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
        <button type="button" disabled={busy || !provider || !model.trim()} onClick={() => test.run(() => testAiModelAction({ provider, model }))} className={ROW_BUTTON}>
          {test.pending ? "Testing…" : "Test"}
        </button>
        <button type="button" disabled={busy || !provider || !model.trim()} onClick={() => save.run(() => saveAiModelAction(choice))} className={CTA_BUTTON}>
          {save.pending ? "Saving…" : "Save"}
        </button>
        {(role.source === "ops" || role.staleOverride) && (
          <button type="button" disabled={busy} onClick={() => reset.run(() => resetAiModelAction({ role: role.role }))} className={ROW_BUTTON}>
            {reset.pending ? "Resetting…" : "Reset to .env"}
          </button>
        )}
      </div>
      <Result result={resultOf} />
    </div>
  );
}
