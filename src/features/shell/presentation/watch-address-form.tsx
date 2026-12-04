"use client";

import type { FormEvent, Ref } from "react";
import { ArrowRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Free text in, no format check here: the onboarding agent works out what it
 * is (an address, a Squads link, or nothing). Clears itself after sending.
 */
export function WatchAddressForm({
  onSubmit,
  busy = false,
  placeholder = "Paste a Solana address, e.g. 8sjM83a4…oEg4bUJ",
  inputRef,
  autoFocus,
}: {
  onSubmit: (text: string) => void;
  /** While the agent runs: input and button disabled. */
  busy?: boolean;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const value = String(new FormData(form).get("address") ?? "");
    if (!value.trim()) return;
    onSubmit(value);
    form.reset();
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-busy={busy || undefined}
      className="rounded-[14px] border border-input bg-card p-3.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7),0_0_0_1px_#232723]"
    >
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          name="address"
          aria-label="Treasury address or Squads link"
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={busy}
          className="h-12 flex-1 bg-background font-mono"
        />
        <Button
          type="submit"
          disabled={busy}
          className="h-12 px-4 font-semibold shadow-[0_8px_24px_-10px_rgba(255,122,26,0.7)]"
        >
          {busy ? "Checking" : "Watch"}
          {busy ? (
            <span
              aria-hidden="true"
              className="block size-3.5 animate-spin rounded-full border-2 border-primary-foreground border-r-transparent motion-reduce:animate-none"
            />
          ) : (
            <ArrowRightIcon />
          )}
        </Button>
      </div>
    </form>
  );
}
