import { cn } from "@/lib/utils";

/** HFOnboard's .btn / .btn-p: the rules screens' buttons. */
const BTN =
  "inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap border px-3.5 text-sm font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";
export const BTN_PRIMARY = cn(
  BTN,
  "border-primary bg-primary text-primary-foreground hover:border-[#ff7347] hover:bg-[#ff7347]",
);
export const BTN_DEFAULT = cn(BTN, "border-border bg-card text-foreground hover:border-line-2 hover:bg-[#1c1c1c]");
