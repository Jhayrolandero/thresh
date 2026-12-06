"use client";

import { useEffect, useState, type ComponentType } from "react";
import { ActivityIcon, BellIcon, BotIcon, CogIcon, FileSignatureIcon, KeyRoundIcon, SendIcon, UsersIcon, WalletIcon, WrenchIcon, ZapIcon, type LucideProps } from "lucide-react";

import { cn } from "@/lib/utils";

import { ADMIN_NAV_GROUPS, pickActiveId, type AdminNavId } from "../domain/admin-nav";

const ICONS: Record<AdminNavId, ComponentType<LucideProps>> = {
  users: UsersIcon,
  activity: ActivityIcon,
  watch: CogIcon,
  alerts: BellIcon,
  telegram: SendIcon,
  drafts: FileSignatureIcon,
  "ai-models": BotIcon,
  proposers: WalletIcon,
  "coingecko-key": KeyRoundIcon,
  helius: ZapIcon,
  setup: WrenchIcon,
};

const IDS = ADMIN_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
const LINE = 120;

const HEADING = "px-3 pb-2 font-mono text-[11px] font-normal tracking-[0.08em] text-dim uppercase";

/** The operator sidebar's section links: in-page anchors, the one being read marked by scroll position (or by the click). */
export function AdminNavLinks() {
  const [active, setActive] = useState<AdminNavId | null>(IDS[0]);

  useEffect(() => {
    const read = () => {
      const tops = IDS.flatMap((id) => {
        const el = document.getElementById(id);
        return el ? [{ id, top: el.getBoundingClientRect().top }] : [];
      });
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      setActive(pickActiveId(tops, LINE, atBottom));
    };
    // The page's sections stream in; each one that lands moves the others, so read again then too.
    const els = IDS.flatMap((id) => {
      const el = document.getElementById(id);
      return el ? [el] : [];
    });
    const io = new IntersectionObserver(read, { rootMargin: `-${LINE}px 0px -55% 0px`, threshold: [0, 1] });
    for (const el of els) io.observe(el);
    const mo = new MutationObserver(read);
    const host = document.getElementById(IDS[0])?.parentElement;
    if (host) mo.observe(host, { childList: true, subtree: true });
    window.addEventListener("scroll", read, { passive: true });
    read();
    return () => {
      io.disconnect();
      mo.disconnect();
      window.removeEventListener("scroll", read);
    };
  }, []);

  function go(e: React.MouseEvent<HTMLAnchorElement>, id: AdminNavId) {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
    setActive(id);
  }

  return (
    <>
      {ADMIN_NAV_GROUPS.map((g, i) => (
        <div key={g.label} className={cn("flex flex-col gap-0.5", i === 0 ? "pt-5" : "pt-6")}>
          <h2 className={HEADING}>{g.label}</h2>
          <ul className="flex flex-col gap-0.5" aria-label={g.label}>
            {g.items.map((item) => {
              const Icon = ICONS[item.id];
              const on = active === item.id;
              return (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    onClick={(e) => go(e, item.id)}
                    aria-current={on ? "location" : undefined}
                    className={cn("flex h-[38px] items-center gap-2.5 px-3 text-[13.5px] text-[#d4d4d4] hover:bg-raise hover:text-white", on && "bg-raise text-white shadow-[inset_2px_0_0_var(--foreground)]")}
                  >
                    <Icon className={cn("size-4 shrink-0", on ? "text-accent-text" : "text-muted-foreground")} strokeWidth={1.75} aria-hidden />
                    {item.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}
