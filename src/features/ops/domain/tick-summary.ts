/** What a "Check now" reports (the watch loop's tick summary has this shape, and more). */
export type TickSummaryInput = {
  durationMs: number;
  treasuries: { status: string; alerts: number; posted: number }[];
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a "Check now" did, in one line: how many treasuries, how long, what it made, and what went wrong. */
export function tickSummaryText(summary: TickSummaryInput): string {
  const results = summary.treasuries;
  if (results.length === 0) return "No treasury to check.";
  const seconds = Math.max(1, Math.round(summary.durationMs / 1000));
  const alerts = results.reduce((n, r) => n + r.alerts, 0);
  const posted = results.reduce((n, r) => n + r.posted, 0);
  const failed = results.filter((r) => r.status === "error" || r.status === "timeout").length;
  const busy = results.filter((r) => r.status === "busy").length;
  const parts = [`Checked ${plural(results.length, "treasury", "treasuries")} in ${seconds} s`, plural(alerts, "new alert", "new alerts"), `${posted} posted`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (busy > 0) parts.push(`${busy} busy (another check holds it)`);
  return `${parts.join(" · ")}.`;
}
