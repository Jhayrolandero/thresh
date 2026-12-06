"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronDownIcon, HistoryIcon, Maximize2Icon, Minimize2Icon, PlusIcon, TrendingUpIcon, ShieldCheckIcon, TriangleAlertIcon, ListChecksIcon, XIcon, type LucideIcon } from "lucide-react";

import { ensureGuest } from "@/features/auth/presentation/ensure-guest";
import { useWalletLogin } from "@/features/auth/presentation/wallet-login-provider";
import { parseNetwork } from "@/features/treasury/domain/network";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

import type { SideChatView } from "../application/side-chat";
import type { SquadPick } from "../domain/member-squads";
import { queueNote, settleNote, type QueuedNote } from "../domain/queued-note";
import { AGENT_NAME } from "../domain/onboarding";
import {
  PAGE_LABELS,
  NEW_CHAT_TITLE,
  PAGE_PROMPTS,
  SAVE_FAILED_LINE,
  SIDE_CHAT_LOGIN_LINE,
  contextLine,
  earlierLabel,
  mentionsIn,
  pageOfPath,
  threadTitle,
  type ChatPage,
  type Mention,
  type PromptIcon,
  type SavedTurn,
  type ThreadSummary,
} from "../domain/side-chat";
import { AgentAvatar } from "./agent-avatar";
import { queuePhase, turnFromSaved } from "./chat-turn";
import { createReadGate } from "./read-gate";
import { followSession, keepsConversation } from "./session-follow";
import { isNearBottom } from "./scroll-follow";
import { PAGE_ICONS, SideChatComposer } from "./side-chat-composer";
import { QueuedNoteChip } from "./side-chat-parts";
import { useSideChatState } from "./side-chat-state";
import { SideChatThreads } from "./side-chat-threads";
import { SideChatTurn } from "./side-chat-turn";
import { useChatContext } from "./use-chat-context";
import { useThreshChat } from "./use-thresh-chat";

const SIDE_CHAT_API_PATH = "/api/side-chat";
/** The app's top bar is 48px: the drawer starts under it (and at the top of the window once it has scrolled away). */
const TOP_BAR_PX = 48;

/** What GET /api/side-chat answers (see SideChatView), plus: logged in, but the saved chats could not be read. */
type Loaded = SideChatView & { saveFailed?: boolean };

const ICON_BUTTON = "grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-raise hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

const PROMPT_ICONS: Record<PromptIcon, LucideIcon> = { "trend-up": TrendingUpIcon, vault: ShieldCheckIcon, alert: TriangleAlertIcon, rules: ListChecksIcon };

/**
 * The side chat with Thresh (HFSideChat boards): a drawer over the page from the right, the page dimmed behind it; the header's
 * "Ask the agent" button opens it, on every treasury page (Dashboard, Rules, Alerts). The treasury and its network come from
 * the page, the page from the route. Closing only hides it, so a running turn is not cut off and the conversation is there when it opens again.
 * `wallet` is the server's reading of the session: it is what makes the saved chats load again when somebody logs in or out
 * (a guest who logs in while an answer streams keeps that conversation; see followSession).
 */
export function SideChat({ address, wallet }: { address: string; wallet: string | null }) {
  return (
    <Suspense fallback={null}>
      <SideChatDrawer address={address} wallet={wallet} />
    </Suspense>
  );
}

/** The distance from the top of the window to the drawer's top: under the top bar, which scrolls away with the page. */
function useDrawerTop(): number {
  const [top, setTop] = useState(TOP_BAR_PX);
  useEffect(() => {
    const update = () => setTop(Math.max(0, TOP_BAR_PX - window.scrollY));
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return top;
}

function SideChatDrawer({ address, wallet }: { address: string; wallet: string | null }) {
  const state = useSideChatState();
  const pathname = usePathname();
  const network = parseNetwork(useSearchParams().get("network") ?? undefined);
  const page = pageOfPath(pathname);
  const top = useDrawerTop();
  const open = state?.open ?? false;
  // Nothing is read or mounted until the drawer is opened once; after that it stays mounted (hidden when closed).
  const [opened, setOpened] = useState(false);
  if (open && !opened) setOpened(true);

  useEffect(() => {
    if (!open || !state) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) state.setOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open, state]);

  if (!state || (!opened && !open)) return null;
  return (
    <>
      {open && <div className="fixed inset-x-0 bottom-0 z-30 bg-[rgba(5,6,6,0.55)]" style={{ top }} onClick={() => state.setOpen(false)} aria-hidden="true" />}
      <aside
        aria-label={`${AGENT_NAME} side chat`}
        hidden={!open}
        style={{ top }}
        className={cn(
          "fixed right-0 bottom-0 z-40 flex max-w-full flex-col border-l border-line-2 bg-background shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)] transition-[width] duration-200 motion-reduce:transition-none",
          state.wide ? "w-[70vw]" : "w-[460px]",
        )}
      >
        <DrawerBody address={address} network={network} page={page} wallet={wallet} open={open} />
      </aside>
    </>
  );
}

/** What the drawer has read for this treasury and network: the visitor's chats, the open conversation, and whose they are. */
type DrawerChats = {
  /** The treasury and network they were read for. */
  place: string;
  /** The wallet they were read for (null: a guest); see followSession. */
  readFor: string | null;
  /** The wallet a turn was carried to across a login (followSession "carry"), null when none was. */
  carriedTo: string | null;
  threads: ThreadSummary[];
  conversation: Conversation;
  saveFailed: boolean;
};

/**
 * Loads the visitor's chats for this treasury and keeps which conversation is open; the conversation itself is keyed by its id.
 * A change of treasury or network, a logout or a wallet switch reads everything again (the conversation is unmounted); a guest
 * who logs in while a turn streams keeps the conversation and its request, and the chats are read for the wallet once the turn ends.
 */
function DrawerBody({ address, network, page, wallet, open }: { address: string; network: SolanaNetwork; page: ChatPage; wallet: string | null; open: boolean }) {
  const place = `${address}:${network}`;
  const [loaded, setLoaded] = useState<DrawerChats | null>(null);
  /** Whether a turn of the open conversation is streaming (the conversation reports it): a login then keeps it on screen. */
  const [running, setRunning] = useState(false);
  const context = useChatContext(address, network, open);
  /**
   * The read that may still change the selection (opening a thread, refreshing the list). Each is made for the selection of
   * its moment: starting a new chat, sending a message, opening another thread, or a change of treasury, network or
   * session aborts it, and a result that arrives anyway is dropped (never over a new conversation, its draft or its running turn).
   */
  const [reads] = useState(createReadGate);

  const here = loaded?.place === place ? loaded : null;
  const follow = here ? followSession({ readFor: here.readFor, wallet, running, carriedTo: here.carriedTo }) : "reload";
  // Decided in render, not in an effect: the first render after the login already has the new wallet, and must not unmount the turn.
  if (here && follow === "carry" && here.carriedTo !== wallet) setLoaded({ ...here, carriedTo: wallet });
  const openId = here?.conversation.id ?? null;

  useEffect(() => {
    if (follow === "same") return;
    // The session changed: a read made for the previous one no longer applies.
    reads.cancel();
    if (follow === "carry") return;
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    const failed = (): Loaded => ({ loggedIn: wallet !== null, threadId: null, threads: [], turns: [], saveFailed: true });
    const keep = follow === "settle" ? openId : null;
    void (async () => {
      if (keep !== null) {
        // The carried turn has ended: the open conversation is the wallet's now, so it stays (same key, not remounted).
        const view = await readChats(address, network, keep, controller.signal).catch(failed);
        if (!live()) return;
        if (view.saveFailed || keepsConversation(view, keep)) {
          setLoaded((previous) => (previous && previous.place === place ? { ...previous, readFor: wallet, carriedTo: null, threads: view.saveFailed ? previous.threads : view.threads, saveFailed: view.saveFailed === true } : previous));
          return;
        }
      }
      const view = await readChats(address, network, undefined, controller.signal).catch(failed);
      if (live()) setLoaded({ place, readFor: wallet, carriedTo: null, threads: view.threads, conversation: conversationOf(view), saveFailed: view.saveFailed === true });
    })();
    return () => {
      controller.abort();
      reads.cancel();
    };
  }, [follow, place, address, network, wallet, openId, reads]);

  const current = here && follow !== "reload" ? here : null;
  /** Applies a change to this treasury's chats only: a result for another treasury or network changes nothing (a change of session cancels its reads). */
  const updateWith = (change: (previous: DrawerChats) => Partial<DrawerChats>) => setLoaded((previous) => (previous && previous.place === place ? { ...previous, ...change(previous) } : previous));
  const update = (change: Partial<DrawerChats>) => updateWith(() => change);

  if (!current) {
    return (
      <>
        <div className="flex h-[61px] shrink-0 items-center gap-2.5 border-b border-border px-4">
          <AgentAvatar size={30} className="rounded-[7px]" />
          <span className="font-bold">{AGENT_NAME}</span>
        </div>
        <div className="flex flex-1 flex-col justify-end gap-3 px-4 py-[18px]" aria-busy="true">
          <span className="t-shimmer h-4 w-2/3" aria-hidden="true" />
          <span className="t-shimmer h-4 w-1/2" aria-hidden="true" />
        </div>
      </>
    );
  }

  const refresh = () => {
    const controller = reads.begin();
    readChats(address, network, current.conversation.id, controller.signal).then(
      (view) => {
        if (!controller.signal.aborted) update({ threads: view.threads });
      },
      () => {},
    );
  };
  const openThread = (id: string) => {
    const controller = reads.begin();
    readChats(address, network, id, controller.signal).then(
      (view) => {
        if (!controller.signal.aborted) update({ threads: view.threads, conversation: conversationOf(view) });
      },
      () => {
        if (!controller.signal.aborted) update({ saveFailed: true });
      },
    );
  };
  /**
   * "+": the new chat is created on the server now (it shows in the history as "New chat"), or the empty one the visitor
   * already has is opened; `preferId` is the open conversation's own id when it is empty, so it becomes that chat and nothing is
   * replaced. A guest who has not chatted yet has no cookie, so the server only hands the id back: the chat is saved with its first message.
   * If the server cannot be reached the chat is local until its first message.
   */
  const startNew = (preferId?: string) => {
    const id = preferId ?? crypto.randomUUID();
    const controller = reads.begin();
    createChat(address, network, id, controller.signal).then(
      (threadId) => {
        if (controller.signal.aborted) return;
        updateWith((previous) => ({
          ...(previous.conversation.id === threadId ? {} : { conversation: { id: threadId, turns: [] } }),
          threads: previous.threads.some((t) => t.id === threadId) ? previous.threads : [{ id: threadId, title: NEW_CHAT_TITLE, updatedAt: Date.now() }, ...previous.threads],
        }));
      },
      () => {
        if (!controller.signal.aborted) update({ conversation: { id, turns: [] } });
      },
    );
  };
  return (
    <SideChatConversation
      key={current.conversation.id}
      conversation={current.conversation}
      address={address}
      network={network}
      page={page}
      wallet={wallet}
      threads={current.threads}
      saveFailed={current.saveFailed}
      context={context}
      open={open}
      onNew={startNew}
      onOpenThread={openThread}
      onSent={(id, text) => {
        reads.cancel();
        // A chat made with "+" is listed as "New chat" until its first message gives it a title.
        const titled = { id, title: threadTitle(text), updatedAt: Date.now() };
        update({ threads: current.threads.some((t) => t.id === id) ? current.threads.map((t) => (t.id === id && t.title === NEW_CHAT_TITLE ? titled : t)) : [titled, ...current.threads] });
      }}
      onSettled={refresh}
      onRunning={setRunning}
    />
  );
}

/** The conversation that is open: its id (made here for a new one, so the first message and the thread agree) and the turns saved so far. */
type Conversation = { id: string; turns: SavedTurn[] };

function conversationOf(view: SideChatView): Conversation {
  return { id: view.threadId ?? crypto.randomUUID(), turns: view.turns };
}

/** Creates the wallet's new chat on the server (or finds its empty one): the id of the chat to open. */
async function createChat(address: string, network: SolanaNetwork, threadId: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${SIDE_CHAT_API_PATH}/threads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ treasury: { address, network }, threadId }),
    signal,
  });
  if (!response.ok) throw new Error("not created");
  return ((await response.json()) as { threadId: string }).threadId;
}

async function readChats(address: string, network: SolanaNetwork, thread: string | undefined, signal?: AbortSignal): Promise<Loaded> {
  const query = new URLSearchParams({ address, network, ...(thread ? { thread } : {}) });
  const response = await fetch(`${SIDE_CHAT_API_PATH}?${query}`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("not loaded");
  return (await response.json()) as Loaded;
}

/** "Log in to keep your chats on every device": a guest's chats are saved in this browser, and move to the wallet at login. */
function LoginLine() {
  const login = useWalletLogin();
  return (
    <p className="shrink-0 border-b border-border px-4 py-2 text-[12.5px] text-dim">
      <button type="button" onClick={() => login.open()} className="cursor-pointer text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {SIDE_CHAT_LOGIN_LINE}
      </button>
    </p>
  );
}

function SideChatConversation({
  conversation,
  address,
  network,
  page,
  wallet,
  threads,
  saveFailed,
  context,
  open,
  onNew,
  onOpenThread,
  onSent,
  onSettled,
  onRunning,
}: {
  conversation: Conversation;
  address: string;
  network: SolanaNetwork;
  page: ChatPage;
  wallet: string | null;
  threads: ThreadSummary[];
  saveFailed: boolean;
  context: ReturnType<typeof useChatContext>;
  open: boolean;
  onNew: (preferId?: string) => void;
  onOpenThread: (id: string) => void;
  onSent: (threadId: string, text: string) => void;
  onSettled: () => void;
  /** Told whether a turn is streaming (false once it ends or this conversation closes): a login keeps a streaming conversation. */
  onRunning: (running: boolean) => void;
}) {
  const state = useSideChatState();
  const [pageOn, setPageOn] = useState(true);
  const chat = useThreshChat({
    api: SIDE_CHAT_API_PATH,
    beforeSend: ensureGuest,
    body: { treasury: { address, network }, page: pageOn ? page : null, threadId: conversation.id },
    initialTurns: conversation.turns.map(turnFromSaved),
  });
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState<QueuedNote | null>(null);
  const [listing, setListing] = useState(false);
  // "Now" for the dates of the list and the separator: read when the conversation opens and each time the list is toggled, never in render.
  const [now, setNow] = useState(() => Date.now());
  /** "+" or "New chat" in the list: from an empty chat the new chat is this one (nothing piles up), else a new one. */
  const startNew = () => {
    setListing(false);
    onNew(chat.turns.length === 0 ? conversation.id : undefined);
  };
  const toggleListing = () => {
    setNow(Date.now());
    setListing((value) => !value);
  };
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const pickedRef = useRef<Mention[]>([]);
  /** Whether the thread is scrolled to its bottom: only then do new words pull the view down (not while reading earlier ones). */
  const followRef = useRef(true);
  // How many turns were saved when this conversation opened (it is keyed by its id, so this is fixed for its life).
  const [savedCount] = useState(conversation.turns.length);

  // The queued note goes out when the turn it waited for ends with an answer.
  const phase = chat.turns.at(-1)?.phase ?? null;
  const settledPhase = queuePhase(chat.turns.at(-1));
  const previousPhase = useRef(settledPhase);
  const sendRef = useRef(chat.send);
  useEffect(() => {
    sendRef.current = chat.send;
  });
  useEffect(() => {
    const settled = settleNote(note, previousPhase.current, settledPhase);
    previousPhase.current = settledPhase;
    if (settled.send === null) return;
    setNote(settled.queued);
    sendRef.current(settled.send.text, undefined, settled.send.mentions);
  }, [settledPhase, note]);

  // A turn that ended refreshes the list of chats (its title, its place).
  const settledRef = useRef(onSettled);
  useEffect(() => {
    settledRef.current = onSettled;
  });
  useEffect(() => {
    if ((phase === "done" || phase === "error") && chat.turns.length > savedCount) settledRef.current();
  }, [phase, chat.turns.length, savedCount]);

  useEffect(() => {
    onRunning(chat.running);
  }, [onRunning, chat.running]);
  useEffect(() => () => onRunning(false), [onRunning]);

  // Keeps the newest words in view while the answer streams in, but only for a reader who is at the bottom.
  useEffect(() => {
    const thread = threadRef.current;
    if (thread && followRef.current) thread.scrollTop = thread.scrollHeight;
  }, [chat.turns]);

  // Opening the drawer puts the cursor in the composer.
  useEffect(() => {
    if (open && !listing) textareaRef.current?.focus();
  }, [open, listing]);

  const sendNow = (text: string, network?: SolanaNetwork) => {
    followRef.current = true;
    onSent(conversation.id, text);
    chat.send(text, network, mentionsIn(text, pickedRef.current));
  };
  const submit = (text: string) => {
    if (chat.running) setNote(queueNote(note, text, mentionsIn(text, pickedRef.current)));
    else sendNow(text);
    setDraft("");
    pickedRef.current = [];
  };
  /** "Check this Squad": the address as the message, the card's network beside it. */
  const checkSquad = (squad: SquadPick) => {
    sendNow(squad.multisig, squad.network);
    setDraft("");
  };
  const focusComposer = () => textareaRef.current?.focus();

  const title = threadTitle(chat.turns[0]?.text);
  const replied = chat.turns.some((turn) => turn.phase === "done");
  const live = chat.turns.length > savedCount;
  const line = contextLine(page, context.context);
  const PageIcon = PAGE_ICONS[page];
  const failed = saveFailed || chat.turns.some((turn) => turn.unsaved);
  const firstSaved = conversation.turns[0];

  return (
    <>
      <header className="flex shrink-0 items-center gap-2.5 border-b border-border px-4 py-3.5">
        <AgentAvatar size={30} className="rounded-[7px]" />
        <div className="flex min-w-0 flex-col gap-px">
          <span className="font-bold">{AGENT_NAME}</span>
          <button type="button" onClick={toggleListing} aria-expanded={listing} className="flex min-w-0 cursor-pointer items-center gap-1 self-start text-xs text-dim outline-none hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <span className="truncate">{title}</span>
            <ChevronDownIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          <button type="button" onClick={startNew} aria-label="New chat" title="New chat" className={ICON_BUTTON}>
            <PlusIcon className="size-4" strokeWidth={1.75} />
          </button>
          <button type="button" onClick={toggleListing} aria-label="Chat history" title="Chat history" aria-pressed={listing} className={cn(ICON_BUTTON, listing && "bg-raise text-foreground")}>
            <HistoryIcon className="size-4" strokeWidth={1.75} />
          </button>
          <button type="button" onClick={() => state?.setWide(!state.wide)} aria-label={state?.wide ? "Make it narrower" : "Make it wider"} title={state?.wide ? "Narrower" : "Wider"} className={ICON_BUTTON}>
            {state?.wide ? <Minimize2Icon className="size-4" strokeWidth={1.75} /> : <Maximize2Icon className="size-4" strokeWidth={1.75} />}
          </button>
          <button type="button" onClick={() => state?.setOpen(false)} aria-label={`Close ${AGENT_NAME}`} title="Close" className={ICON_BUTTON}>
            <XIcon className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      </header>
      {wallet === null && <LoginLine />}
      {failed && (
        <p role="status" className="shrink-0 border-b border-primary/35 bg-primary/12 px-4 py-2 text-[12.5px]">
          {SAVE_FAILED_LINE}
        </p>
      )}
      {listing && (
        <SideChatThreads
          threads={threads}
          activeId={conversation.id}
          now={now}
          onOpen={(id) => {
            setListing(false);
            if (id !== conversation.id) onOpenThread(id);
          }}
          onNew={startNew}
        />
      )}
      <div hidden={listing} className="flex min-h-0 flex-1 flex-col">
        <div ref={threadRef} onScroll={(event) => (followRef.current = isNearBottom(event.currentTarget))} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mt-auto flex flex-col gap-3.5 p-4 [&>*]:shrink-0">
            {firstSaved && (
              <div className="flex items-center gap-2.5 text-[11.5px] text-dim">
                <span className="h-px flex-1 bg-border" />
                {earlierLabel(firstSaved.askedAt, now)}
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
            {chat.turns.map((turn, index) => (
              <SideChatTurn
                key={turn.id}
                turn={turn}
                latest={index === chat.turns.length - 1}
                treasury={{ address, network }}
                onRetry={() => {
                  followRef.current = true;
                  chat.retry();
                  focusComposer();
                }}
                onRegenerate={() => {
                  followRef.current = true;
                  chat.regenerate();
                }}
                onCheckSquad={checkSquad}
                onPasteInstead={focusComposer}
              />
            ))}
          </div>
        </div>
        <div className="shrink-0 border-t border-border px-4 pt-3 pb-3.5">
          {!live && pageOn && (
            <div className="mb-2.5 flex flex-col gap-2">
              <div className="flex items-start gap-2">
                <span className="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border border-line-2 px-2 text-xs font-medium text-muted-foreground">
                  <PageIcon className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  Looking at: {PAGE_LABELS[page]}
                </span>
                {line && <span className="text-[12.5px] leading-[1.4] text-muted-foreground">{line}</span>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PAGE_PROMPTS[page].map((prompt) => {
                  const Icon = PROMPT_ICONS[prompt.icon];
                  return (
                    <button
                      key={prompt.id}
                      type="button"
                      onClick={() => {
                        setDraft(prompt.prompt);
                        focusComposer();
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-line-2 px-2.5 text-[12.5px] font-medium outline-none transition-colors hover:border-dim hover:bg-raise focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <Icon className="size-[13px] text-primary" strokeWidth={1.75} aria-hidden="true" />
                      {prompt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {note !== null && (
            <div className="mb-2.5">
              <QueuedNoteChip text={note.text} onCancel={() => setNote(null)} />
            </div>
          )}
          <SideChatComposer
            value={draft}
            onChange={setDraft}
            onSend={submit}
            running={chat.running}
            replied={replied}
            page={page}
            pageOn={pageOn}
            onPageOff={() => setPageOn(false)}
            options={context.mentions}
            onMention={(mention) => void (pickedRef.current = [...pickedRef.current, mention])}
            textareaRef={textareaRef}
          />
        </div>
      </div>
    </>
  );
}
