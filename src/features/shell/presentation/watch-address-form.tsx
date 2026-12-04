"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

export function WatchAddressForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("address") ?? "").trim();
    if (!isSolanaAddress(value)) {
      setError("That does not look like a Solana address. It should be 32-44 base58 characters.");
      return;
    }
    setError(null);
    router.push(`/t/${value}`);
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="rounded-[14px] border border-input bg-card p-3.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7),0_0_0_1px_#232723]"
    >
      <div className="flex gap-2">
        <Input
          name="address"
          aria-label="Solana address"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "address-error" : undefined}
          placeholder="Paste a Solana address, e.g. 8sjM83a4…oEg4bUJ"
          autoComplete="off"
          spellCheck={false}
          className="h-12 flex-1 bg-background font-mono"
          onChange={() => setError(null)}
        />
        <Button type="submit" className="h-12 px-4 font-semibold shadow-[0_8px_24px_-10px_rgba(255,122,26,0.7)]">
          Watch
          <ArrowRightIcon />
        </Button>
      </div>
      {error && (
        <p id="address-error" role="alert" className="mt-2.5 text-[13px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
