import { TreasuriesSidebar } from "@/features/shell/presentation/app-sidebar";

// Matches every route without a more specific sidebar, so soft navigation away from /admin swaps back.
export default function SidebarTreasuries() {
  return <TreasuriesSidebar />;
}
