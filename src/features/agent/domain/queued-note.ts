import type { Mention } from "./side-chat";

/**
 * The side chat's queued note (eden ChatPane QueuedNoteChip): text sent while Thresh is working waits as
 * one note, and goes out when the turn that was running ends well. Pure, so it can be specified.
 */
export type TurnPhase = "running" | "done" | "error";

/** A queued note: its text and the mentions picked in it (the agent needs them, e.g. a rule's id, when it goes out). */
export type QueuedNote = { text: string; mentions: Mention[] };

/** One note at a time: a note sent while another waits replaces it (as eden does). Blank text queues nothing. */
export function queueNote(queued: QueuedNote | null, text: string, mentions: Mention[] = []): QueuedNote | null {
  const note = text.trim();
  return note ? { text: note, mentions } : queued;
}

/**
 * What a turn's phase change does to the queued note. It is sent (text and mentions together) when the turn it waited for
 * finishes with an answer (running to done); after a failure it keeps waiting (the user can retry or cancel it).
 */
export function settleNote(queued: QueuedNote | null, from: TurnPhase | null, to: TurnPhase | null): { queued: QueuedNote | null; send: QueuedNote | null } {
  if (queued !== null && from === "running" && to === "done") return { queued: null, send: queued };
  return { queued, send: null };
}
