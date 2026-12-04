import { ClipboardCheckIcon, EyeIcon, ListChecksIcon, SendIcon, type LucideIcon } from "lucide-react";

import { QUICK_PROMPTS, type QuickPrompt } from "../domain/quick-prompts";

const ICONS: Record<QuickPrompt["id"], LucideIcon> = {
  watch: EyeIcon,
  rule: ListChecksIcon,
  telegram: SendIcon,
  fix: ClipboardCheckIcon,
};

/** HFHome's chips: each puts an example in the composer for the user to edit and send. */
export function QuickPromptChips({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {QUICK_PROMPTS.map(({ id, label, prompt }) => {
        const Icon = ICONS[id];
        return (
          <button
            key={id}
            type="button"
            onClick={() => onPick(prompt)}
            className="inline-flex h-[30px] items-center gap-[7px] rounded-full border border-input px-3 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:border-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
