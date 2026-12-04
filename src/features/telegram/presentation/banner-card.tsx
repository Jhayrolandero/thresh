import type { ReactNode } from "react";

import { TelegramIcon } from "./telegram-icon";

/** The card of HFAlerts' Telegram banner: the dithered panel with the orange Telegram tile, then the content. */
export function BannerCard({ state, children }: { state: string; children: ReactNode }) {
  return (
    <section
      data-testid="telegram-banner"
      data-state={state}
      className="grid grid-cols-[260px_1fr] overflow-hidden rounded-xl border border-input bg-card max-md:grid-cols-1"
    >
      <div className="dz dz-fade dz-accent relative min-h-[230px] max-md:min-h-[120px]">
        <div className="absolute bottom-[18px] left-[18px] z-[2] grid size-14 place-items-center rounded-xl bg-primary shadow-[0_10px_30px_-8px_rgba(255,122,26,0.8)]">
          <TelegramIcon size={30} fill="#0B0D0C" />
        </div>
      </div>
      <div className="flex flex-col gap-3.5 px-[26px] py-6">{children}</div>
    </section>
  );
}
