import type { CSSProperties, ReactNode } from "react";

import { GLOW, glowStyle } from "@/features/treasury/presentation/dashboard/tile-parts";
import { cn } from "@/lib/utils";

import { TelegramIcon } from "./telegram-icon";

/**
 * The Telegram banner's card. Unlinked ("link"): a dithered strip at its left with the accent Telegram tile, a warm orb
 * in the top-right corner, then the content. Linked: a teal glow and ring in the corner and no strip.
 */
export function BannerCard({ state, variant = "link", children }: { state: string; variant?: "link" | "linked"; children: ReactNode }) {
  const linked = variant === "linked";
  const style: CSSProperties | undefined = linked ? glowStyle(GLOW.teal, "100% 0%") : undefined;
  return (
    <section data-testid="telegram-banner" data-state={state} style={style} className="relative flex flex-wrap overflow-hidden border border-border bg-card">
      {!linked && (
        <div className="relative min-h-[220px] flex-[0_0_220px] overflow-hidden border-r border-border max-md:min-h-[120px] max-md:flex-[1_1_100%] max-md:border-r-0 max-md:border-b" aria-hidden>
          {/* The app's own dither (.dz) under the canvas's dithered strip; .dz sets its own position, so it sits in a placed wrapper. */}
          <div className="absolute inset-0 opacity-15">
            <div className="dz dz-fade dz-accent size-full" />
          </div>
          <div className="t-dither absolute inset-0" />
          <div className="absolute bottom-6 left-6 z-[2] grid size-[52px] place-items-center bg-primary">
            <TelegramIcon size={24} color="#0a0a0a" />
          </div>
        </div>
      )}
      {linked ? (
        <div aria-hidden className="t-obj t-obj-teal t-ring" style={{ width: 130, height: 130, top: -34, right: -34 }} />
      ) : (
        <div aria-hidden className="t-obj t-obj-warm t-orb" style={{ width: 130, height: 130, top: -30, right: -30 }} />
      )}
      <div className={cn("relative flex min-w-0 flex-[1_1_420px] flex-col gap-3.5 p-6")}>{children}</div>
    </section>
  );
}
