import type { SaveJob } from "./handle-callback";

/**
 * A tapped Save, made durable: the webhook answers the tap at once and starts this run, which makes the
 * change (a rule, a rename, or a Squads vote that can take a while) and edits the proposal's message. If the
 * step fails for good (a crash or timeout mid-way), the action is marked failed and its message says the
 * outcome is unconfirmed, so nothing is left "running" in silence.
 */
export async function saveActionWorkflow(job: SaveJob): Promise<void> {
  "use workflow";
  try {
    await finishSaveStep(job);
  } catch {
    await markUnconfirmedStep(job);
  }
}

async function finishSaveStep(job: SaveJob): Promise<void> {
  "use step";
  const { createServerActionFinisher } = await import("./server-answer");
  await createServerActionFinisher().finishById(job.actionId, job.callback);
}
// Never retried: drafting a vote sends a transaction, and the finisher already turns every failure it sees
// into "failed" on the message; what it can't see (a crash) is handled by markUnconfirmedStep.
finishSaveStep.maxRetries = 0;

async function markUnconfirmedStep(job: SaveJob): Promise<void> {
  "use step";
  const { createServerActionFinisher } = await import("./server-answer");
  await createServerActionFinisher().unconfirmed(job.actionId, job.callback);
}
// Only touches an action still "running", so a retry changes nothing twice.
markUnconfirmedStep.maxRetries = 3;
