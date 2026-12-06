import { isChangeRefusal } from "./change-refusals";
import { RULE_CHANGES, RULE_CHOICE_ACTIONS } from "./proposed-action";

/**
 * What the model was offered and what each tool did in one run, small enough to keep in a workflow step's
 * output: so a run that answered in prose after "trying" something can be told apart from one whose tool
 * refused, failed to parse, or was never offered.
 *
 * It is persisted, so it holds only words we chose: tool names, fixed category labels, our own refusal sentences
 * (change-refusals.ts) and the validated action plus rule ids the session listed this turn. Nothing a provider,
 * a driver or the model wrote goes in: no error message, no raw tool input, no output text.
 */
export type ToolTraceEntry =
  /** The tools open to the model in this step ("all": no restriction). */
  | { step: number; offered: string[] | "all" }
  | {
      step: number;
      tool: string;
      /** ok: ran (see detail for "skipped"); refused: the tool said no; error: the tool failed; invalid: the call did not parse or named no tool. */
      status: "ok" | "refused" | "error" | "invalid";
      detail?: string;
      /** Only for a call that ran: its action and the listed rule ids (see traceArgs). */
      args?: string;
    };

/** Tools whose inputs are worth keeping: they carry rule ids and an action. */
const KEEPS_ARGS: ReadonlySet<string> = new Set(["choose_rule", "draft_vote", "change_rule"]);
const ACTIONS: ReadonlySet<string> = new Set<string>([...RULE_CHANGES, ...RULE_CHOICE_ACTIONS]);
/** A status word of ours ("proposed", "no_change"): lowercase letters and underscores only, so nothing else fits. */
const STATUS_WORD = /^[a-z_]{1,24}$/;
/** A tool name; a call may name one that does not exist, and that is the model's text. */
const TOOL_NAME = /^[a-z_]{1,40}$/;
const toolOf = (tool: string): string => (TOOL_NAME.test(tool) ? tool : "unknown_tool");
/** An error class name (never its message). */
const ERROR_NAME = /^[A-Za-z_]{1,40}$/;

/**
 * The call's action and the rule ids it named that the session listed this turn, as JSON. Any other id (one the
 * model made up or copied from the user's message) is only counted, never written down.
 */
export function traceArgs(tool: string, input: unknown, isListedRule: (id: string) => boolean): string | undefined {
  if (!KEEPS_ARGS.has(tool) || typeof input !== "object" || input === null) return undefined;
  const { action, change, ruleId, ruleIds } = input as Record<string, unknown>;
  const verb = [action, change].find((v): v is string => typeof v === "string" && ACTIONS.has(v));
  const named = [...(typeof ruleId === "string" ? [ruleId] : []), ...(Array.isArray(ruleIds) ? ruleIds : [])].filter((id): id is string => typeof id === "string");
  const listed = named.filter(isListedRule);
  const unlisted = named.length - listed.length;
  return JSON.stringify({ ...(verb ? { action: verb } : {}), ruleIds: listed, ...(unlisted > 0 ? { unlisted } : {}) });
}

/** A tool's result as a trace entry. A refusal keeps its text only when it is one of our own sentences. */
export function traceResult(step: number, tool: string, input: unknown, output: unknown, isListedRule: (id: string) => boolean): ToolTraceEntry {
  const out = typeof output === "object" && output !== null ? (output as Record<string, unknown>) : {};
  const args = traceArgs(tool, input, isListedRule);
  tool = toolOf(tool);
  const withArgs = args === undefined ? {} : { args };
  if (typeof out.refused === "string") return { step, tool, status: "refused", detail: isChangeRefusal(out.refused) ? out.refused : "refused", ...withArgs };
  if (out.status === "refused") return { step, tool, status: "refused", detail: "refused", ...withArgs };
  if (typeof out.error === "string") return { step, tool, status: "error", detail: "tool error", ...withArgs };
  if (typeof out.skipped === "string") return { step, tool, status: "ok", detail: "skipped", ...withArgs };
  return { step, tool, status: "ok", ...(typeof out.status === "string" && STATUS_WORD.test(out.status) ? { detail: out.status } : {}), ...withArgs };
}

/** A call that threw, or that the SDK refused to run (invalid input, unknown tool): the error's class name, no message, no input. */
export function traceFailure(step: number, tool: string, error: unknown, invalid: boolean): ToolTraceEntry {
  tool = toolOf(tool);
  const name = error instanceof Error && ERROR_NAME.test(error.name) ? error.name : "Error";
  return { step, tool, status: invalid ? "invalid" : "error", detail: name };
}
