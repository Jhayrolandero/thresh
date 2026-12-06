import { describe, expect, it } from "vitest";

import { isPublicHttpUrl, miniAppVoteUrl, suggestionButtons, urlKeyboard, voteButtons } from "@/features/telegram/domain/vote-buttons";

const DRAFT = "2b7c9a51-0d2e-4f43-9b8a-5c1d2e3f4a5b";
const VAULT = "3AKLyQqJy2vtwPD1gbCXB7bCGxhyYf6k7nCRKPwS3idi";
const PUBLIC = { appBaseUrl: "https://thresh.example/", miniAppUrl: null };

describe("voteButtons", () => {
  it("mainnet: Vote opens the vote page, Open in Squads the Squad's transactions on app.squads.so", () => {
    expect(voteButtons(PUBLIC, { draftId: DRAFT, address: VAULT, network: "mainnet" })).toEqual([
      { text: "Vote", url: `https://thresh.example/t/${VAULT}/votes/${DRAFT}` },
      { text: "Open in Squads", url: `https://app.squads.so/squads/${VAULT}/transactions` },
    ]);
  });

  it("devnet: the page carries ?network=devnet and there is no Squads button (app.squads.so has no devnet view)", () => {
    expect(voteButtons(PUBLIC, { draftId: DRAFT, address: VAULT, network: "devnet" })).toEqual([{ text: "Vote", url: `https://thresh.example/t/${VAULT}/votes/${DRAFT}?network=devnet` }]);
  });

  it("with a Mini App set up, Vote opens it on the draft (startapp) instead of the page", () => {
    const [vote] = voteButtons({ ...PUBLIC, miniAppUrl: "https://t.me/thresh_treasury_bot/vote" }, { draftId: DRAFT, address: VAULT, network: "devnet" });
    expect(vote).toEqual({ text: "Vote", url: `https://t.me/thresh_treasury_bot/vote?startapp=${DRAFT}` });
  });

  it("leaves Vote out when the app's address is local or private (Telegram can't open it), keeps Open in Squads", () => {
    for (const appBaseUrl of ["http://localhost:3100", "http://127.0.0.1:3100", "http://192.168.1.4:3000", "http://10.0.0.2", "http://172.20.1.1", "http://thresh.localhost:3217", "not a url"]) {
      expect(voteButtons({ appBaseUrl, miniAppUrl: null }, { draftId: DRAFT, address: VAULT, network: "mainnet" }).map((b) => b.text)).toEqual(["Open in Squads"]);
    }
    expect(voteButtons({ appBaseUrl: "http://localhost:3100", miniAppUrl: null }, { draftId: DRAFT, address: VAULT, network: "devnet" })).toEqual([]);
  });
});

describe("suggestionButtons", () => {
  it("one button, Create proposal, to the suggestion's page; the Mini App on it when one is set up", () => {
    expect(suggestionButtons(PUBLIC, { suggestionId: DRAFT, address: VAULT, network: "mainnet" })).toEqual([{ text: "Create proposal", url: `https://thresh.example/t/${VAULT}/votes/${DRAFT}` }]);
    expect(suggestionButtons({ ...PUBLIC, miniAppUrl: "https://t.me/thresh_treasury_bot/vote" }, { suggestionId: DRAFT, address: VAULT, network: "mainnet" })).toEqual([
      { text: "Create proposal", url: `https://t.me/thresh_treasury_bot/vote?startapp=${DRAFT}` },
    ]);
  });

  it("none where Telegram can't open the link (the text carries it then)", () => {
    expect(suggestionButtons({ appBaseUrl: "http://localhost:3100", miniAppUrl: null }, { suggestionId: DRAFT, address: VAULT, network: "mainnet" })).toEqual([]);
  });
});

describe("isPublicHttpUrl", () => {
  it("accepts public http(s) hosts only", () => {
    expect(isPublicHttpUrl("https://thresh.example")).toBe(true);
    expect(isPublicHttpUrl("http://thresh.vercel.app/x")).toBe(true);
    expect(isPublicHttpUrl("https://8.8.8.8")).toBe(true);
    expect(isPublicHttpUrl("ftp://thresh.example")).toBe(false);
    expect(isPublicHttpUrl("http://localhost")).toBe(false);
    expect(isPublicHttpUrl("http://[::1]:3000")).toBe(false);
    expect(isPublicHttpUrl("http://intranet")).toBe(false);
    expect(isPublicHttpUrl("http://172.15.0.1")).toBe(true);
    expect(isPublicHttpUrl("http://172.16.0.1")).toBe(false);
  });
});

describe("urlKeyboard and miniAppVoteUrl", () => {
  it("puts the link buttons in one row, and sends no keyboard when there are none", () => {
    expect(urlKeyboard([{ text: "Vote", url: "https://a.example" }, { text: "Open in Squads", url: "https://b.example" }])).toEqual({
      inline_keyboard: [[{ text: "Vote", url: "https://a.example" }, { text: "Open in Squads", url: "https://b.example" }]],
    });
    expect(urlKeyboard([])).toBeUndefined();
    expect(urlKeyboard(undefined)).toBeUndefined();
  });

  it("keeps the Mini App path and sets startapp", () => {
    expect(miniAppVoteUrl("https://t.me/bot/app", DRAFT)).toBe(`https://t.me/bot/app?startapp=${DRAFT}`);
  });
});
