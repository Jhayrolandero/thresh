import type { ReactNode } from "react";
import { AppFooter } from "./app-footer";
import { AppSidebar } from "./app-sidebar";

/** Sidebar plus main column; every page sits inside it. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <AppSidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col px-8">{children}</div>
        <AppFooter />
      </main>
    </div>
  );
}
