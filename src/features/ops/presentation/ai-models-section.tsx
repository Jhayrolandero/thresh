import { loadAiModels } from "../application/admin-data";
import type { AiModelsView } from "../application/ai-models-view";
import { AiModelControls } from "./ai-model-controls";
import { Chip, MONO_LABEL, SectionShell, Unreadable, type ChipTone } from "./parts";

const TITLE = "AI models";
const DESCRIPTION = "Which provider and model each role uses. One at a time, no fallback: a switch takes effect within 30 seconds.";

const SOURCE_TONE: Record<"ops" | "env" | "default", ChipTone> = { ops: "solid", env: "set", default: "plain" };
const SOURCE_LABEL = { ops: "ops", env: ".env", default: "default" } as const;

export async function AiModelsSection() {
  let data: AiModelsView;
  try {
    data = await loadAiModels();
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  return (
    <SectionShell title={TITLE} description={DESCRIPTION}>
      <div className="flex flex-col gap-3" data-ai-models="">
        {data.roles.map((role) => (
          <div key={role.role} className="flex flex-col gap-3 border border-border bg-card px-4 py-3 hover:border-line-2" data-ai-role={role.role}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex min-w-48 flex-col gap-0.5">
                <span className="text-[13.5px] font-semibold">{role.title}</span>
                <span className="text-xs text-dim">{role.use}</span>
              </div>
              <span className="font-mono text-[13px] tabular-nums" data-ai-in-use="">
                {role.inUse ?? "not usable"}
              </span>
              {role.source && <Chip tone={SOURCE_TONE[role.source]}>{SOURCE_LABEL[role.source]}</Chip>}
              {role.source === "ops" && role.changedBy && (
                <span className="text-xs text-muted-foreground">
                  set by <span className="font-mono tabular-nums">{role.changedBy}</span>, {role.changedAgo}
                </span>
              )}
            </div>
            {role.broken && (
              <div role="alert" className="border border-primary/45 bg-primary/10 px-3 py-2 text-[13px] text-accent-text">
                {role.broken}
              </div>
            )}
            {role.staleOverride && (
              <div role="alert" className="border border-primary/45 bg-primary/10 px-3 py-2 text-[13px] text-accent-text">
                The saved choice <span className="font-mono">{role.staleOverride}</span> is ignored: its provider is no longer set up. This role follows {role.envVar} until you save a model or reset.
              </div>
            )}
            <div className="flex flex-wrap items-baseline gap-2 text-[13px]">
              <span className={MONO_LABEL}>Last error</span>
              {role.lastError ? (
                <span className="font-mono text-xs text-accent-text">
                  {role.lastError.text} <span className="text-dim">({role.lastError.ago})</span>
                </span>
              ) : (
                <span className="text-muted-foreground">none</span>
              )}
            </div>
            <AiModelControls role={role} providers={data.providers} />
          </div>
        ))}
      </div>
    </SectionShell>
  );
}
