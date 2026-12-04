import { DatabaseIcon } from "lucide-react";

export function AppFooter() {
  return (
    <footer className="mt-2 flex items-center gap-2 border-t border-border px-8 pt-5 pb-3 text-xs text-dim">
      <DatabaseIcon className="size-[13px]" />
      <span>Data by CoinGecko API</span>
    </footer>
  );
}
