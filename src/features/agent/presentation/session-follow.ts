/**
 * How the side chat follows a change of session (a login or a logout in this page: the server's reading of the wallet changes
 * after router.refresh()). Plain functions, so they can be specified.
 *
 * - "same": the chats on screen were read for this session; nothing to do.
 * - "carry": a guest logged in while a turn is streaming. The conversation stays mounted (unmounting it would abort the request,
 *   and the server does not save an aborted answer); the turn finishes into the thread the wallet has taken over.
 * - "settle": that carried turn has ended. The chats are read again for the wallet, asking for the open conversation: it is
 *   the wallet's now, so it stays open (not remounted) and only the list of chats is refreshed.
 * - "reload": anything else (a logout, a wallet switch, a login with nothing streaming, or the session leaving the wallet a turn
 *   was carried to): the chats are read again from scratch, as when the drawer first opens.
 */
export type SessionFollow = "same" | "carry" | "settle" | "reload";

/**
 * `readFor`: the wallet the chats on screen were read for (null: a guest). `wallet`: the session's wallet now. `running`: a turn of the
 * open conversation is streaming. `carriedTo`: the wallet a turn was carried to (see "carry"), null when none was.
 */
export function followSession({ readFor, wallet, running, carriedTo }: { readFor: string | null; wallet: string | null; running: boolean; carriedTo: string | null }): SessionFollow {
  // A carried conversation belongs to the wallet it was carried to: it stays only while that wallet is the session. A logout (even
  // back to "no wallet", which is what the chats were read for) or a switch drops it, mid-answer too.
  if (carriedTo !== null) {
    if (wallet !== carriedTo) return "reload";
    return running ? "carry" : "settle";
  }
  if (readFor === wallet) return "same";
  // Only a guest becoming a wallet keeps the conversation: their thread moves to the wallet. After a logout or a switch the
  // open thread is somebody else's, so it must not stay on screen.
  if (readFor === null && wallet !== null && running) return "carry";
  return "reload";
}

/** "settle": the read asked for the open conversation; it stays open only when the server opened that same thread for the wallet. */
export function keepsConversation(view: { threadId: string | null }, conversationId: string): boolean {
  return view.threadId === conversationId;
}
