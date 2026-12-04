import { Suspense, type ReactNode } from "react";
import { notFound } from "next/navigation";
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

  return (
    <>
      <TreasuryHeader address={address} />
      {children}
    </>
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
