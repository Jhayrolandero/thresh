import { ThreshChat, type ChatAccount } from "@/features/agent/presentation/thresh-chat";
import { AgentAvatar } from "@/features/agent/presentation/agent-avatar";

export function FirstVisitPrompt({ initialDraft, account = null }: { initialDraft?: string; account?: ChatAccount | null }) {
  return (
    <ThreshChat
      initialDraft={initialDraft}
      account={account}
      hero={
        <div className="flex flex-col items-start gap-2.5">
          <div className="t-avatar grid size-12 place-items-center border border-primary/45" aria-hidden>
            <AgentAvatar size={32} />
          </div>
          <h1 className="text-[38px] leading-[1.1] font-semibold tracking-[-0.025em]">Which treasury should I watch?</h1>
          <p className="text-[15px] text-muted-foreground">
            Paste a Squads vault or any Solana address. Add rules in your own words if you like.
          </p>
        </div>
      }
    />
  );
}
