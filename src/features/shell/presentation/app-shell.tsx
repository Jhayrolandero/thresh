import type { ReactNode } from "react";

import { WalletLoginProvider } from "@/features/auth/presentation/wallet-login-provider";
import { watchIntervalMs, watchIntervalPhrase } from "@/features/watch/domain/watch-interval";

import { AppSidebar } from "./app-sidebar";
import { ShellStateProvider } from "./shell-state";
import { SidebarSlot } from "./sidebar-toggle";
import { StatusBar } from "./status-bar";
import { TopBar } from "./top-bar";

/** Top bar, sidebar, page, status bar; every page sits inside it. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellStateProvider>
      <WalletLoginProvider appBaseUrl={process.env.APP_BASE_URL?.trim() || null}>
      <div className="flex min-h-screen flex-col">
        <TopBar />
        <div className="flex min-h-0 flex-1 flex-wrap items-stretch">
          <SidebarSlot>
            <AppSidebar />
          </SidebarSlot>
          <main className="flex min-w-0 flex-[999_1_560px] flex-col">{children}</main>
        </div>
        <StatusBar pace={watchIntervalPhrase(watchIntervalMs(process.env.WATCH_INTERVAL_MS))} />
      </div>
      </WalletLoginProvider>
    </ShellStateProvider>
  );
}
