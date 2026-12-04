import { cn } from "@/lib/utils";

/** HFOnboard's .btn / .btn-p: the rules screens' buttons. */
const BTN =
  "inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-sm font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";
export const BTN_PRIMARY = cn(
  BTN,
  "border-primary bg-primary text-primary-foreground shadow-[0_8px_24px_-10px_rgba(255,122,26,0.7)] hover:border-[#FF8C3A] hover:bg-[#FF8C3A]",
);
export const BTN_DEFAULT = cn(BTN, "border-input bg-secondary text-foreground hover:border-muted-foreground");
