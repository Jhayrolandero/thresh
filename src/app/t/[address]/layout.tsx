import { Suspense, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { readServerSession } from "@/features/auth/application/server-auth";
import { SideChat } from "@/features/agent/presentation/side-chat-panel";
import { AskAgentButton, SideChatProvider } from "@/features/agent/presentation/side-chat-state";
import { TreasuryHeader } from "@/features/shell/presentation/treasury-header";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

async function TreasuryScope({
  params,
  children,
}: {
  params: Promise<{ address: string }>;
  children: ReactNode;
}) {
  const { address } = await params;
  if (!isSolanaAddress(address)) notFound();
  const session = await readServerSession();

  return (
    // The "Ask the agent" button (bottom-right) opens Thresh's side chat, a drawer over the page on every tab (Dashboard, Rules, Alerts).
    <SideChatProvider>
      <TreasuryHeader address={address} />
      <div className="flex flex-1 flex-col gap-5 px-7 pt-7 pb-8">{children}</div>
      <SideChat address={address} wallet={session?.wallet ?? null} />
      <AskAgentButton />
    </SideChatProvider>
  );
}

// Reading params is request-time work; Suspense keeps the shell prerenderable.
export default function TreasuryLayout({ children, params }: LayoutProps<"/t/[address]">) {
  return (
    <Suspense fallback={null}>
      <TreasuryScope params={params}>{children}</TreasuryScope>
    </Suspense>
  );
}
