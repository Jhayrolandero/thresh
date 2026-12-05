"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOutIcon, ShieldIcon } from "lucide-react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { announceSessionChange } from "./session-signal";
import { logOut } from "./solana-wallets";

/**
 * The logged-in wallet in the header (Main-squads artboard: a dither square and the short
 * address). Clicking it opens a menu: Admin (operators only, decided on the server) and Log out, which clears the session cookie.
 */
export function AccountMenu({ wallet, admin = false }: { wallet: string; admin?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const leave = async () => {
    setLeaving(true);
    await logOut().catch(() => {});
    setOpen(false);
    setLeaving(false);
    router.refresh();
    announceSessionChange();
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Logged in as ${wallet}`}
        data-wallet={wallet}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 cursor-pointer items-center gap-2 border border-border px-2.5 font-mono text-xs text-muted-foreground hover:border-line-2 hover:text-foreground"
      >
        <span className="t-avatar block size-4" aria-hidden />
        {shortenAddress(wallet)}
      </button>
      {open && (
        <div role="menu" className="absolute top-9 right-0 z-40 min-w-40 border border-line-2 bg-card p-1 shadow-[0_12px_32px_rgba(0,0,0,0.6)]">
          {admin && (
            <Link
              href="/admin"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex h-8 w-full items-center gap-2 px-2.5 text-left text-[13px] text-muted-foreground hover:bg-raise hover:text-foreground"
            >
              <ShieldIcon className="size-3.5" strokeWidth={1.75} aria-hidden />
              Admin
            </Link>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={leaving}
            onClick={leave}
            className="flex h-8 w-full cursor-pointer items-center gap-2 px-2.5 text-left text-[13px] text-muted-foreground hover:bg-raise hover:text-foreground disabled:opacity-60"
          >
            <LogOutIcon className="size-3.5" strokeWidth={1.75} aria-hidden />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
