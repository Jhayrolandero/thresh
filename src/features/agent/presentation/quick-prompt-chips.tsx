import { EyeIcon, ListChecksIcon, SendIcon, SparkleIcon, type LucideIcon } from "lucide-react";

import { QUICK_PROMPTS, type QuickPrompt } from "../domain/quick-prompts";

const ICONS: Record<QuickPrompt["id"], LucideIcon> = {
  watch: EyeIcon,
  rule: ListChecksIcon,
  telegram: SendIcon,
  fix: SparkleIcon,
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
            className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-3 text-[13px] whitespace-nowrap text-foreground transition-colors outline-none hover:border-line-2 hover:bg-raise focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
