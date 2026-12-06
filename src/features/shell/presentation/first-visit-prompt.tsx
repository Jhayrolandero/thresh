import { ThreshChat } from "@/features/agent/presentation/thresh-chat";

export function FirstVisitPrompt({ initialDraft }: { initialDraft?: string }) {
  return (
    <ThreshChat
      initialDraft={initialDraft}
      hero={<h1 className="text-center text-[38px] leading-[1.1] font-semibold tracking-[-0.025em]">Which treasury should I watch?</h1>}
    />
  );
}
