"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { SearchIcon } from "lucide-react";

import { findWatched, type SearchableTreasury } from "./treasury-search-match";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

/**
 * The top bar's search. Enter jumps to the watched treasury that matches the name or address;
 * a pasted Solana address that is not watched goes to the home chat's box. "/" focuses it.
 */
export function TreasurySearch({ treasuries }: { treasuries: SearchableTreasury[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (event: FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    const match = findWatched(treasuries, text);
    if (match) router.push(match.href);
    else if (isSolanaAddress(text)) router.push(`/?ask=${encodeURIComponent(text)}`);
    else return;
    setQuery("");
    input.current?.blur();
  };

  return (
    <form
      role="search"
      onSubmit={go}
      className="flex h-8 w-full max-w-[440px] items-center gap-2.5 border-x border-border px-2.5 text-dim"
    >
      <SearchIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
      <input
        ref={input}
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Jump to a treasury or paste a Solana address"
        placeholder="Jump to a treasury or paste an address"
        autoComplete="off"
        spellCheck={false}
        className="h-[30px] min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-dim"
      />
      <kbd className="border border-border px-[5px] font-mono text-[11px] leading-4 text-dim">/</kbd>
    </form>
  );
}
