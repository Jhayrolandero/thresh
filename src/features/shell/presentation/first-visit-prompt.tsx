import { ThreshChat } from "@/features/agent/presentation/thresh-chat";
import { LogoMark } from "./logo-mark";

export function FirstVisitPrompt({ initialDraft }: { initialDraft?: string }) {
  return (
    <ThreshChat
      initialDraft={initialDraft}
      hero={
        <div className="flex flex-col items-center gap-3.5 text-center">
          <span className="grid size-11 place-items-center rounded-[7px] bg-primary">
            <LogoMark size={24} />
          </span>
          <h1 className="text-[34px] font-bold tracking-[-0.02em]">Which treasury should I watch?</h1>
          <p className="text-[15px] text-muted-foreground">
            Paste a Squads vault or any Solana address. Add rules in your own words if you like.
          </p>
        </div>
      }
    />
  );
}
