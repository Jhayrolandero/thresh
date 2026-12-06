import { describe, expect, it } from "vitest";

import { followSession, keepsConversation } from "@/features/agent/presentation/session-follow";

const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const OTHER = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const OPEN = "11111111-1111-4111-8111-111111111111";

describe("the side chat across a change of session", () => {
  it("nothing changed: the chats on screen stay as they are, streaming or not", () => {
    expect(followSession({ readFor: null, wallet: null, running: true, carriedTo: null })).toBe("same");
    expect(followSession({ readFor: WALLET, wallet: WALLET, running: false, carriedTo: null })).toBe("same");
  });

  it("a guest logs in while an answer streams: the turn is carried to its end, then the open conversation is kept and only the list is read again", () => {
    // router.refresh() brings the wallet while the turn is still running: the conversation stays mounted, so its request is not aborted.
    const during = followSession({ readFor: null, wallet: WALLET, running: true, carriedTo: null });
    expect(during).toBe("carry");
    // Still streaming after the drawer remembered the carry.
    expect(followSession({ readFor: null, wallet: WALLET, running: true, carriedTo: WALLET })).toBe("carry");
    // The answer has arrived (saved by the server into the thread the wallet took over): read for the wallet, keep the conversation.
    expect(followSession({ readFor: null, wallet: WALLET, running: false, carriedTo: WALLET })).toBe("settle");
    // The wallet's read opens that same thread: it stays open (same id, not remounted).
    expect(keepsConversation({ threadId: OPEN }, OPEN)).toBe(true);
    // Once read for the wallet, nothing more to do.
    expect(followSession({ readFor: WALLET, wallet: WALLET, running: false, carriedTo: null })).toBe("same");
  });

  it("the open thread is not the wallet's after all (it was never saved): the chats are read from scratch", () => {
    expect(keepsConversation({ threadId: null }, OPEN)).toBe(false);
  });

  it("a guest logs in with nothing streaming: read everything again, as before", () => {
    expect(followSession({ readFor: null, wallet: WALLET, running: false, carriedTo: null })).toBe("reload");
  });

  it("a logout or a wallet switch never keeps the open thread on screen, even mid-answer: it is somebody else's now", () => {
    expect(followSession({ readFor: WALLET, wallet: null, running: true, carriedTo: null })).toBe("reload");
    expect(followSession({ readFor: WALLET, wallet: OTHER, running: true, carriedTo: null })).toBe("reload");
    expect(followSession({ readFor: WALLET, wallet: null, running: false, carriedTo: null })).toBe("reload");
  });

  it("a guest logs in and then out within one streaming answer: the wallet's conversation is dropped, not left on screen for the guest", () => {
    // Login mid-answer: carried to the wallet.
    expect(followSession({ readFor: null, wallet: WALLET, running: true, carriedTo: null })).toBe("carry");
    // Logout before the answer ends: the session is back to "no wallet", which is what the chats were read for, but the open thread
    // is the wallet's now (a guest send to it would be refused). Read everything again from scratch.
    expect(followSession({ readFor: null, wallet: null, running: true, carriedTo: WALLET })).toBe("reload");
    expect(followSession({ readFor: null, wallet: null, running: false, carriedTo: WALLET })).toBe("reload");
  });

  it("a switch to another wallet within the carried answer drops it too", () => {
    expect(followSession({ readFor: null, wallet: OTHER, running: true, carriedTo: WALLET })).toBe("reload");
    expect(followSession({ readFor: null, wallet: OTHER, running: false, carriedTo: WALLET })).toBe("reload");
  });
});
