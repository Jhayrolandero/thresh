import { createUIMessageStream, createUIMessageStreamResponse, type LanguageModel } from "ai";
import { z } from "zod";

import { mintGuest, ownerFromRequest } from "@/features/auth/application/server-auth";
import type { Owner } from "@/features/auth/domain/owner";
import { isJsonRequest, isSameOrigin } from "@/features/auth/presentation/request-guard";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";
import { parseNetwork } from "@/features/treasury/domain/network";

import { getModel } from "../application/get-model";
import { runOnboarding } from "../application/onboarding-agent";
import type { OnboardingDeps } from "../application/onboarding-session";
import { createSideChat, RegenerateRefusedError, ThreadRefusedError, type SideChat, type StartedTurn } from "../application/side-chat";
import { ChatRepository, type SavedAnswer } from "../data/chat-repository";
import { MAX_CHAT_TEXT, sanitizeChat } from "../domain/chat-history";
import type { ModelRole } from "../domain/model-role";
import { isRetryableOutcome } from "../domain/onboarding";
import { CHAT_PAGES, MAX_MENTIONS, MENTION_KINDS, actionOf, answerText, cleanMentions, focusTurn, mentionsTurn, type PageFocus } from "../domain/side-chat";
import type { OnboardUIMessage } from "./onboard-message";
import { chatMessagesSchema, createServerOnboardingDeps } from "./onboard-route";

/** The model role the side chat runs on. */
export const SIDE_CHAT_ROLE: ModelRole = "agent";

/** The POST body: the conversation (the browser's own history is only used when the chat has no owner to save it for) and where it is. */
const requestBody = z.object({
  messages: chatMessagesSchema,
  treasury: z.object({ address: z.string(), network: z.enum(SOLANA_NETWORKS) }),
  /** The page the user is on; null when they removed the page chip: the turn then goes without the page and its treasury. */
  page: z.enum(CHAT_PAGES).nullable(),
  /** The thread the turn belongs to: made by the browser (a uuid) when the first message of a new chat is sent. Saved turns need it. */
  threadId: z.string().uuid().optional(),
  /** What the message mentions (picked in the @ menu); checked again here before the agent reads it. */
  mentions: z
    .array(z.object({ kind: z.enum(MENTION_KINDS), label: z.string().max(200), ref: z.string().max(100) }))
    .max(MAX_MENTIONS)
    .optional(),
  /** The network of the Squad card the message came from ("Check this Squad"); typed addresses leave it out. */
  network: z.enum(SOLANA_NETWORKS).optional(),
  /** The same question again: the unanswered or failed earlier try is replaced instead of kept beside it. */
  retry: z.boolean().optional(),
  /** A regenerate: the id of the question (the newest turn) whose finished answer is asked for again; the old one is removed once the new one is saved. */
  regenerate: z.string().uuid().optional(),
});

/** The "+" body: the treasury and the id the browser made for the new chat. */
const newThreadBody = z.object({
  treasury: z.object({ address: z.string(), network: z.enum(SOLANA_NETWORKS) }),
  threadId: z.string().uuid(),
});

export type SideChatHandlerDeps = {
  /** The agent's deps for this request's logged-in wallet (null: nobody logged in; a guest has no wallet, so no edit rights). */
  deps: (wallet: string | null) => OnboardingDeps;
  model: () => LanguageModel;
  /** Who a request is: the logged-in wallet (its session cookie), else the guest (its guest cookie), else null. Never read from the body. */
  owner: (request: Request) => Owner | null;
  /** A new guest and the Set-Cookie header that makes it theirs, for the first guest message; null when guests can't be signed (no secret). */
  newGuest: () => { owner: Owner; setCookie: string } | null;
  chat: () => SideChat;
  now?: () => number;
  /** Where server-side save failures are reported; the default logs the error's name only (a driver message can echo connection details). */
  log?: (message: string, error: unknown) => void;
};

const FOREIGN = "Send this from the Thresh site.";

/** The POSTs write (and the first one makes a guest and sets their cookie): only this site's own pages, as JSON, may send them. Null when allowed. */
function refused(request: Request): Response | null {
  if (!isSameOrigin(request)) return Response.json({ error: FOREIGN }, { status: 403 });
  if (!isJsonRequest(request)) return Response.json({ error: FOREIGN }, { status: 415 });
  return null;
}

const logError = (message: string, error: unknown) => console.error(message, error instanceof Error ? error.name : "unknown error");

/** Builds the GET (the saved thread) and POST (one turn) handlers of the side chat. Injected deps keep them testable. */
export function createSideChatHandlers({ deps, model, owner: ownerOf, newGuest, chat, now = Date.now, log = logError }: SideChatHandlerDeps) {
  /** The panel's first read: login state, the owner's threads for this treasury and the turns of the open one (?thread= asks for one). */
  async function GET(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const address = url.searchParams.get("address") ?? "";
    if (!isSolanaAddress(address)) return Response.json({ error: "Not a treasury address." }, { status: 400 });
    const treasury = { address, network: parseNetwork(url.searchParams.get("network") ?? undefined) };
    const thread = url.searchParams.get("thread");
    if (thread !== null && !z.string().uuid().safeParse(thread).success) return Response.json({ error: "Not a chat thread." }, { status: 400 });
    const owner = ownerOf(request);
    let view;
    try {
      // A visitor with no session and no guest cookie has nothing to read, so no database is needed (and no cookie is made here).
      view = owner ? await chat().load(owner, treasury, thread ?? undefined) : { loggedIn: false, threadId: null, threads: [], turns: [] };
    } catch (error) {
      log("side chat: the saved thread could not be loaded", error);
      return Response.json({ error: "The chat could not be loaded." }, { status: 503 });
    }
    return Response.json(view, { headers: { "Cache-Control": "no-store" } });
  }

  /**
   * "+": creates the owner's new empty chat for this treasury now (or hands back the empty one it already has) so it shows in the history.
   * A visitor with no owner yet (a guest who has not chatted) gets their own id back and nothing is saved: the guest cookie is made by the first message.
   */
  async function NEW(request: Request): Promise<Response> {
    const foreign = refused(request);
    if (foreign) return foreign;
    const owner = ownerOf(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Not a new chat." }, { status: 400 });
    }
    const parsed = newThreadBody.safeParse(body);
    if (!parsed.success || !isSolanaAddress(parsed.data.treasury.address)) return Response.json({ error: "Not a new chat." }, { status: 400 });
    try {
      if (owner === null) return Response.json({ threadId: parsed.data.threadId }, { headers: { "Cache-Control": "no-store" } });
      const threadId = await chat().openNew(owner, parsed.data.treasury, parsed.data.threadId);
      if (threadId === null) return Response.json({ error: "That chat is not yours." }, { status: 403 });
      return Response.json({ threadId }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      log("side chat: a new chat could not be created", error);
      return Response.json({ error: "The chat could not be created." }, { status: 503 });
    }
  }

  async function POST(request: Request): Promise<Response> {
    // Before anything is read or made: a cross-site POST (a form carrying JSON as text/plain, with the Lax cookie withheld) must not make a guest.
    const foreign = refused(request);
    if (foreign) return foreign;
    const parsed = await readBody(request);
    if (parsed === null) return Response.json({ error: "Send a message to Thresh." }, { status: 400 });
    const { sent, treasury, focus, retry, regenerate, threadId, mentions } = parsed;
    if (sent.text.length > MAX_CHAT_TEXT) return Response.json({ error: "That message is too long." }, { status: 400 });
    // The owner is the session's (wallet) or the guest cookie's; a body can't name one. A first guest message makes the guest (and sets the cookie on the answer).
    let owner = ownerOf(request);
    let setCookie: string | null = null;
    if (owner === null && threadId) {
      const guest = newGuest();
      if (guest) {
        owner = guest.owner;
        setCookie = guest.setCookie;
      }
    }
    const wallet = owner?.kind === "wallet" ? owner.id : null;
    if (owner !== null && !threadId) return Response.json({ error: "Send the chat thread's id with the message." }, { status: 400 });

    // With an owner: the thread is the model's history and where the turn is kept. If that fails the turn still runs,
    // with what could be read (never the browser's history), and the panel says this turn won't be kept.
    let saved: SideChat | null = null;
    let started: StartedTurn = { saved: false, threadId: null, questionId: null, history: sent.history };
    if (owner !== null && threadId) {
      try {
        saved = chat();
        started = await saved.start({ owner, treasury, threadId, text: sent.text, retry, regenerate, browserHistory: sent.history });
      } catch (error) {
        started = { saved: false, threadId: null, questionId: null, history: [], error };
      }
      // A thread id that is not this owner's: nothing is saved and nothing runs.
      if (started.error instanceof ThreadRefusedError) return Response.json({ error: "That chat is not yours." }, { status: 403 });
      if (started.error instanceof RegenerateRefusedError) return Response.json({ error: "That answer can't be regenerated." }, { status: 409 });
    }
    const action = actionOf(sent.text);
    const mentioned = mentionsTurn(cleanMentions(mentions));

    const stream = createUIMessageStream<OnboardUIMessage>({
      execute: async ({ writer }) => {
        const startedAt = now();
        if (owner !== null) {
          if (!started.saved) {
            log("side chat: the turn could not be saved", started.error);
            writer.write({ type: "data-unsaved", id: "unsaved", data: { saved: false } });
          } else {
            // The saved question's id: the panel sends it back to regenerate this answer.
            if (started.questionId) writer.write({ type: "data-saved", id: "saved", data: { questionId: started.questionId } });
            // Saved, but the earlier try shows beside it: nothing is lost, so the panel is not alarmed.
            if (started.retryError) log("side chat: the earlier try could not be replaced", started.retryError);
          }
        }
        /** Saves the answer; false (logged) when it was not kept. */
        const finish = async (answer: SavedAnswer): Promise<boolean> => {
          if (owner === null || !saved) return true;
          try {
            const kept = await saved.finish(owner, started, answer, (error) => log("side chat: the replaced answer could not be removed", error));
            if (!kept && started.saved) log("side chat: the answer was not saved", new Error("refused"));
            return kept;
          } catch (error) {
            log("side chat: the answer could not be saved", error);
            return false;
          }
        };

        const textIds = new Set<string>();
        const steps = new Map<string, SavedAnswer["steps"][number]>();
        try {
          const run = await runOnboarding({
            text: sent.text,
            // The page's treasury first (the tools only read addresses the user wrote), then the conversation, then what the message mentions.
            history: [...(focus ? [focusTurn(focus)] : []), ...started.history, ...(mentioned ? [mentioned] : [])],
            deps: deps(wallet),
            model,
            focus: focus ?? undefined,
            action: action ?? undefined,
            network: parsed.network,
            abortSignal: request.signal,
            onStep: (step) => {
              steps.set(step.id, step);
              writer.write({ type: "data-step", id: step.id, data: step });
            },
            onText: (step, delta) => {
              const id = `text-${step}`;
              if (!textIds.has(id)) {
                textIds.add(id);
                writer.write({ type: "text-start", id });
              }
              writer.write({ type: "text-delta", id, delta });
            },
          });
          for (const id of textIds) writer.write({ type: "text-end", id });
          const outcome = {
            result: run.result,
            agent: run.agent,
            ...(run.undecidedLine ? { undecidedLine: run.undecidedLine } : {}),
            ...(run.reply ? { reply: run.reply } : {}),
          };
          const votes = (run.votes ?? []).map((v) => ({ status: v.status, draft: v.draft }));
          // A caller who left gets no answer saved: the turn reads as interrupted when they come back, not as the offline line.
          if (!request.signal.aborted) {
            // An undecided or offline answer is an error card with Retry on screen, so it is saved as failed:
            // a reload shows the same card, and a Retry replaces it instead of piling up beside it.
            const status = isRetryableOutcome(outcome) ? "failed" : "done";
            const kept = await finish({ text: answerText(outcome), steps: run.steps, outcome, votes, durationMs: now() - startedAt, status });
            // The question was kept but its answer was not: the panel says so too (a start failure already did).
            if (!kept && started.saved) writer.write({ type: "data-unsaved", id: "unsaved", data: { saved: false } });
          }
          writer.write({ type: "data-outcome", id: "outcome", data: outcome });
          if (run.renamed?.length) writer.write({ type: "data-renamed", id: "renamed", data: run.renamed });
          if (votes.length) writer.write({ type: "data-votes", id: "votes", data: votes });
          // The cards of find_my_squads: a live view, not saved (the answer text is).
          if (run.squads) writer.write({ type: "data-squads", id: "squads", data: run.squads });
          // The rules compile_rule turned this message's words into: shown as a preview with an Add rule button (never saved by the agent).
          if (run.ruleProposals.length > 0) writer.write({ type: "data-compiled", id: "compiled", data: run.ruleProposals });
        } catch (error) {
          if (!request.signal.aborted) {
            await finish({ text: "", steps: [...steps.values()], outcome: null, votes: [], durationMs: now() - startedAt, status: "failed" });
          }
          throw error;
        }
      },
      // Never forward raw errors: they can carry hosts or keys.
      onError: () => "Thresh hit an error. Try again.",
    });
    return createUIMessageStreamResponse({ stream, ...(setCookie ? { headers: new Headers({ "set-cookie": setCookie }) } : {}) });
  }

  return { GET, POST, NEW };
}

async function readBody(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const parsed = requestBody.safeParse(body);
  if (!parsed.success || !isSolanaAddress(parsed.data.treasury.address)) return null;
  const sent = sanitizeChat(parsed.data.messages);
  if (!sent) return null;
  const { treasury, page } = parsed.data;
  // No page (the chip was removed): the turn goes without the page line and without the treasury's address.
  const focus: PageFocus | null = page ? { ...treasury, page } : null;
  return { sent, treasury, focus, retry: parsed.data.retry === true, regenerate: parsed.data.regenerate, network: parsed.data.network, threadId: parsed.data.threadId, mentions: parsed.data.mentions ?? [] };
}

export const sideChatHandlers = createSideChatHandlers({
  deps: createServerOnboardingDeps,
  model: () => getModel(SIDE_CHAT_ROLE),
  owner: ownerFromRequest,
  newGuest: mintGuest,
  chat: () => createSideChat(new ChatRepository(createServerDb())),
});
