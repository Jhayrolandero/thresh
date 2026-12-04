/**
 * The conversation as the model sees it. The page sends its messages with
 * every request, so they are untrusted: only plain user and assistant text
 * is kept. Tool parts, data parts, system messages and anything else the
 * client sends are dropped, so a kind, a number or a Watch button can only
 * come from tools the server ran for this request.
 */
export type ChatTurn = { role: "user" | "assistant"; text: string };

/** The longest message accepted; older ones are cut to this. */
export const MAX_CHAT_TEXT = 2000;
/** Earlier messages kept (the newest ones): the model needs context, not the whole day. */
export const MAX_HISTORY_TURNS = 20;

type RawMessage = { role: string; parts: { type: string; text?: string }[] };

export type ChatRequest = {
  /** The newest user message, exactly as written. */
  text: string;
  /** Earlier messages, oldest first. */
  history: ChatTurn[];
};

/** Null when there is nothing to answer: the last message must be user text. */
export function sanitizeChat(messages: readonly RawMessage[]): ChatRequest | null {
  const turns: ChatTurn[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const text = message.parts
      .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      .join("\n")
      .trim();
    if (text) turns.push({ role: message.role, text });
  }
  const latest = turns.pop();
  if (!latest || latest.role !== "user") return null;
  const history = turns.slice(-MAX_HISTORY_TURNS).map((turn) => ({ ...turn, text: turn.text.slice(0, MAX_CHAT_TEXT) }));
  return { text: latest.text, history };
}
