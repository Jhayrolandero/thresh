/**
 * What the model was offered and what each tool did in one run, small enough to keep in a workflow step's
 * output: so a run that answered in prose after "trying" something can be told apart from one whose tool
 * refused, failed to parse, or was never offered. Names, statuses and a tool's own refusal text only (our words,
 * never a provider's); tool inputs are kept just for the tools that change something (rule ids and the action,
 * never an address).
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
      args?: string;
    };

const MAX_DETAIL = 200;
/** Tools whose inputs are worth keeping: they carry rule ids and an action, nothing secret. */
const KEEPS_ARGS: ReadonlySet<string> = new Set(["choose_rule", "draft_vote", "change_rule"]);

const cut = (text: string): string => (text.length <= MAX_DETAIL ? text : `${text.slice(0, MAX_DETAIL - 1)}…`);
/** The error's name only: a provider or driver message could echo hosts, addresses or the model's input. */
const nameOf = (error: unknown): string => (error instanceof Error ? error.name : "unknown error");

const argsOf = (tool: string, input: unknown): Pick<Extract<ToolTraceEntry, { tool: string }>, "args"> => {
  if (!KEEPS_ARGS.has(tool)) return {};
  try {
    return { args: cut(JSON.stringify(input) ?? "") };
  } catch {
    return {};
  }
};

/** A tool's result as a trace entry: a refusal or an error says so in its own words; anything else ran. */
export function traceResult(step: number, tool: string, input: unknown, output: unknown): ToolTraceEntry {
  const out = typeof output === "object" && output !== null ? (output as Record<string, unknown>) : {};
  const args = argsOf(tool, input);
  if (typeof out.refused === "string") return { step, tool, status: "refused", detail: cut(out.refused), ...args };
  if (typeof out.error === "string") return { step, tool, status: "error", detail: cut(out.error), ...args };
  if (typeof out.skipped === "string") return { step, tool, status: "ok", detail: cut(`skipped: ${out.skipped}`), ...args };
  return { step, tool, status: "ok", ...(typeof out.status === "string" ? { detail: cut(out.status) } : {}), ...args };
}

/** A call that threw, or that the SDK refused to run (invalid input, unknown tool). */
export function traceFailure(step: number, tool: string, input: unknown, error: unknown, invalid: boolean): ToolTraceEntry {
  return { step, tool, status: invalid ? "invalid" : "error", detail: nameOf(error), ...argsOf(tool, input) };
}
