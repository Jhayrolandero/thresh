/**
 * End-to-end check of the Telegram banner on the Alerts tab in headless
 * Chrome, against a running server and the real database, on the devnet test
 * Squad's vault (E2E_SQUAD_MULTISIG). Logged out, the banner offers no code (making
 * one is a change: only a member may); then it logs in as the Squad's member (a real
 * signature with the e2e key) and uses the real
 * link flow with a fake Telegram: the page issues a code, the message handler
 * (the bot's own) receives "/link <code>" from a made-up group, and the page
 * flips to "Linked to ...". Then Unlink takes it back. Asserts:
 *   - unlinked: the deep link and the /link command carry the same live code,
 *     the countdown reads m:ss and "one use", Copy works
 *   - linked: the group's name and an Unlink button
 *   - unlinked after Unlink, with a fresh code; an unwatched treasury says so
 * Then the actions part, on the devnet demo treasury (never mainnet: nothing here can draft a real vote):
 * a fake Telegram group where Thresh proposes changes. An admin's "keep at least 33% in stablecoins" is shown
 * with Save and Cancel and changes nothing yet; a non-admin is refused (asking, and tapping Save); another
 * admin's Save adds the rule to the database and the Rules tab shows it; Cancel and a tap after the 10 minutes
 * (the handlers' clock is moved) change nothing; pause and delete by tap follow. The group link the demo
 * treasury had is put back, and every row this adds is removed.
 * Then the multi-treasury part: a second fake group follows two treasuries (the demo one and the e2e Squad's vault).
 * An ambiguous request ("which treasury?") shows one button per treasury and saves nothing; tapping the Squad's
 * button continues the same request, shows Save and Cancel with that treasury's name in the first line, and
 * Save adds the rule to the Squad's treasury only (database and its Rules tab), not to the demo one.
 * Screenshots go to .qa/telegram (or --shots=<dir>). Cleans up its own rows.
 * Needs DATABASE_URL and the migrated tables (pnpm db:migrate).
 * Run: pnpm e2e:telegram http://localhost:3500 [--shots=<dir>]
 * Chrome path: CHROME_PATH, else the macOS default install.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { chromium, type Page } from "playwright-core";

import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import { interpretCompile } from "@/features/rules/application/compile-rule";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import type { GroupAnswer } from "@/features/telegram/application/ask-thresh";
import { executeAction } from "@/features/telegram/application/execute-action";
import { createCallbackHandler } from "@/features/telegram/application/handle-callback";
import { createMessageHandler, type TelegramApi } from "@/features/telegram/application/handle-message";
import { TelegramRepository } from "@/features/telegram/data/telegram-repository";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { CHOOSE_TREASURY_LINE, NOT_ADMIN_LINE, NOT_ADMIN_TAP_LINE } from "@/features/telegram/domain/copy";
import { ACTION_TTL_MS, EXPIRED_TEXT } from "@/features/telegram/domain/pending-action";
import { parsePickData } from "@/features/telegram/domain/treasury-choice";
import type { IncomingCallback, IncomingMessage, Sender } from "@/features/telegram/domain/telegram-message";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { linkCodes, telegramActions, telegramChoices, telegramLinks } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { defaultLabel, treasuryLabel } from "@/features/treasury/domain/treasury-label";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { e2eSquad, logInAs } from "./e2e-wallet";

config({ quiet: true });

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BOT = { id: 9208483264, username: "thresh_treasury_bot" };
/** The devnet demo treasury (the one the watch loop's e2e uses): a made-up group is linked to it for the actions part. */
const DEMO_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const ACTIONS_CHAT = { id: -1009999999992, title: "Actions group (fixture)" };
/** A made-up group that follows two treasuries (the multi-treasury part). */
const MULTI_CHAT = { id: -1009999999993, title: "Two treasuries (fixture)" };
const MULTI_RULE_TEXT = "keep at least 42% in stablecoins";
const ADMIN: Sender = { id: 910001, username: "maya", name: "Maya" };
const OTHER_ADMIN: Sender = { id: 910002, name: "Noor Ali" };
const MEMBER: Sender = { id: 910003, username: "sam", name: "Sam" };
// Thresholds the demo treasury's own rules do not use (a rule with the same check is refused as a duplicate).
const RULE_TEXT = "keep at least 33% in stablecoins";
const CANCELLED_RULE_TEXT = "keep at least 36% in stablecoins";
const EXPIRED_RULE_TEXT = "keep at least 39% in stablecoins";
/** A made-up supergroup: the fake Telegram below never sends anywhere. */
const FIXTURE_CHAT = { id: -1009999999991, title: "Studio team (fixture)" };
/** USDC's mint: a real address nobody watches. */
const UNWATCHED = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** The banner's own poll runs every 4 seconds. */
const LINKED_TIMEOUT_MS = 20_000;
const BANNER_TIMEOUT_MS = 30_000;

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/telegram";

const banner = (page: Page, state: string) => page.locator(`[data-testid="telegram-banner"][data-state="${state}"]`);

/** The e2e reads no prices: a price-level rule is refused here, as when the treasury can't be read. */
const noSnapshot = async (): Promise<never> => {
  throw new Error("the e2e reads no treasury snapshot");
};

async function shot(page: Page, name: string): Promise<string> {
  mkdirSync(shotsDir, { recursive: true });
  await page.waitForTimeout(800); // lets the entry settle
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);
  return path;
}

/** A fake Telegram: records what the bot sent, edited and answered. */
function fakeTelegram() {
  const admins = new Set([ADMIN.id, OTHER_ADMIN.id]);
  const buttons: { chatId: number; messageId: number; text: string; save: string; cancel: string }[] = [];
  const sent: string[] = [];
  const choices: { chatId: number; messageId: number; text: string; labels: string[]; data: string[] }[] = [];
  const edits: { messageId: number; text: string }[] = [];
  const answers: { text?: string; alert?: boolean }[] = [];
  let nextMessageId = 5000;
  const api: TelegramApi = {
    sendMessage: async (_chat, text) => void sent.push(text),
    sendWithButtons: async (chatId, text, options) => {
      const messageId = nextMessageId++;
      buttons.push({ chatId, messageId, text, save: options.save, cancel: options.cancel });
      return messageId;
    },
    editChoices: async () => {},
    sendChoices: async (chatId, text, options) => {
      const messageId = nextMessageId++;
      choices.push({ chatId, messageId, text, labels: options.choices.map((c) => c.label), data: options.choices.map((c) => c.data) });
      return messageId;
    },
    editMessage: async (_chat, messageId, text) => void edits.push({ messageId, text }),
    answerCallback: async (_id, text, options) => void answers.push({ text, alert: options?.alert }),
    isAdmin: async (_chat, userId) => admins.has(userId),
    sendTyping: async () => {},
    sendPlaceholder: async () => 0,
    deleteMessage: async () => {},
  };
  return { api, buttons, choices, sent, edits, answers };
}

/** "keep at least N% in stablecoins", compiled the way the agent's compile_rule does (no model: this part is about taps). */
function stableProposal(text: string, threshold: number): ProposedAction {
  const result = interpretCompile(
    { outcome: "rule", text, mode: "all", terms: [{ type: "metric", signal: "stable_share", op: ">=", threshold }] } as never,
    { sourceText: text, heldCoins: null, swapTo: null },
  );
  if (result.status !== "compiled") throw new Error("the fixture rule did not compile");
  return { kind: "add_rule", text: result.text, check: result.check, preview: result.preview, note: result.note };
}

type Parts = { db: ReturnType<typeof createServerDb>; treasuries: TreasuryRepository; telegram: TelegramRepository; fail: (message: string) => void };

async function actionsFlow(page: Page, { db, treasuries, telegram, fail }: Parts) {
  console.log("actions: a fake group on the devnet demo treasury");
  const demo = await treasuries.get(DEMO_VAULT, "devnet");
  if (!demo) return fail("the devnet demo treasury is not watched in this database");
  const rules = new RuleRepository(db);
  const rulesNow = async () => (await rules.listByTreasury(demo.id)).filter((r) => [RULE_TEXT, CANCELLED_RULE_TEXT, EXPIRED_RULE_TEXT].includes(r.text));
  if ((await rulesNow()).length > 0) return fail("a rule from an earlier run is still on the demo treasury: remove it first");

  // The demo treasury's own group link, put back at the end (a treasury has one).
  const previousLink = await telegram.findByTreasury(demo.id);
  console.log(`  the demo treasury ${previousLink ? "had a group link (restored at the end)" : "had no group link"}`);
  const rulesTab = new URL(`/t/${DEMO_VAULT}/rules?network=devnet`, baseUrl).href;
  const fake = fakeTelegram();
  let clock = Date.now();
  let answer: GroupAnswer | null = null;
  const work: Promise<void>[] = [];
  const handleMessage = createMessageHandler({
    bot: BOT,
    api: fake.api,
    telegram,
    treasuries,
    ask: async () => answer ?? { text: "no proposal", actions: [], notes: [], changeRequested: false },
    limiter: createChatLimiter({ now: () => clock }),
    now: () => clock,
    background: (w) => work.push(w),
  });
  const handleCallback = createCallbackHandler({
    api: fake.api,
    telegram,
    treasuries,
    // Real rules and names on the demo treasury; a vote can never be drafted from this script.
    execute: (target, action) =>
      executeAction(
        { manage: { treasuries, rules, snapshot: noSnapshot }, treasuries, draftVote: async () => ({ status: "refused", reason: "the e2e never drafts a vote" }) },
        target,
        action,
      ),
    now: () => clock,
    background: (w) => work.push(w),
  });
  const ask = async (text: string, proposal: ProposedAction, from: Sender): Promise<void> => {
    answer = { text: "Here you go.", actions: [proposal], notes: [], changeRequested: true };
    const message: IncomingMessage = {
      chatId: ACTIONS_CHAT.id,
      chatKind: "supergroup",
      chatTitle: ACTIONS_CHAT.title,
      messageId: 100 + fake.buttons.length,
      from,
      text: `@${BOT.username} ${text}`,
      entities: [{ type: "mention", offset: 0, length: BOT.username.length + 1 }],
    };
    await handleMessage(message);
    await Promise.all(work.splice(0));
  };
  let tapNumber = 0;
  const tap = async (data: string, from: Sender, messageId: number): Promise<void> => {
    const callback: IncomingCallback = { id: `tap-${tapNumber++}`, chatId: ACTIONS_CHAT.id, messageId, data, from };
    await handleCallback(callback);
    await Promise.all(work.splice(0));
  };

  try {
    await telegram.link({ treasuryId: demo.id, chatId: ACTIONS_CHAT.id, chatTitle: ACTIONS_CHAT.title, now: new Date(clock) });
    const ruleProposal = stableProposal(RULE_TEXT, 33);

    console.log("  an admin asks: Save and Cancel are shown, nothing is saved yet");
    await ask(RULE_TEXT, ruleProposal, ADMIN);
    const shown = fake.buttons.at(-1);
    if (!shown?.text.startsWith(`Add this rule?\n"${RULE_TEXT}"\nI'll check that the stablecoin share`)) fail(`the proposal reads "${shown?.text ?? "nothing"}"`);
    if ((await rulesNow()).length > 0) fail("the rule was saved before anyone tapped Save");

    console.log("  a member who is not an admin is refused, asking and tapping");
    await ask(RULE_TEXT, ruleProposal, MEMBER);
    if (fake.sent.at(-1) !== NOT_ADMIN_LINE) fail(`a member asking got "${fake.sent.at(-1) ?? "nothing"}"`);
    if (fake.buttons.length !== 1) fail("a member's request got buttons");
    if (!shown) return fail("no proposal to tap");
    await tap(shown.save, MEMBER, shown.messageId);
    if (fake.answers.at(-1)?.text !== NOT_ADMIN_TAP_LINE) fail(`a member tapping Save got "${fake.answers.at(-1)?.text ?? "nothing"}"`);
    if ((await rulesNow()).length > 0) fail("a member's tap saved the rule");

    console.log("  another admin taps Save: the rule is in the database and on the Rules tab");
    await tap(shown.save, OTHER_ADMIN, shown.messageId);
    const saved = await rulesNow();
    if (saved.length !== 1 || saved[0].enabled !== true) fail(`after Save the demo treasury has ${saved.length} such rules`);
    if (fake.edits.at(-1)?.text !== `Saved by Noor Ali\nAdded: "${RULE_TEXT}"`) fail(`the message was edited to "${fake.edits.at(-1)?.text ?? "nothing"}"`);
    await tap(shown.save, ADMIN, shown.messageId);
    if ((await rulesNow()).length !== 1) fail("a second tap on Save added the rule again");
    await page.goto(rulesTab, { waitUntil: "domcontentloaded" });
    await page.getByText(RULE_TEXT, { exact: true }).first().waitFor({ timeout: BANNER_TIMEOUT_MS }).catch(() => fail("the Rules tab does not show the rule saved from Telegram"));
    await shot(page, "rules-after-telegram-save");

    console.log("  Cancel changes nothing");
    await ask(CANCELLED_RULE_TEXT, stableProposal(CANCELLED_RULE_TEXT, 36), ADMIN);
    const toCancel = fake.buttons.at(-1);
    if (!toCancel) return fail("no proposal to cancel");
    await tap(toCancel.cancel, OTHER_ADMIN, toCancel.messageId);
    if (fake.edits.at(-1)?.text !== "Cancelled by Noor Ali") fail(`Cancel edited the message to "${fake.edits.at(-1)?.text ?? "nothing"}"`);
    await tap(toCancel.save, ADMIN, toCancel.messageId);
    if ((await rulesNow()).some((r) => r.text === CANCELLED_RULE_TEXT)) fail("Save after Cancel added the rule");

    console.log("  a tap after 10 minutes finds it expired");
    await ask(EXPIRED_RULE_TEXT, stableProposal(EXPIRED_RULE_TEXT, 39), ADMIN);
    const toExpire = fake.buttons.at(-1);
    if (!toExpire) return fail("no proposal to expire");
    clock += ACTION_TTL_MS;
    await tap(toExpire.save, ADMIN, toExpire.messageId);
    if (fake.edits.at(-1)?.text !== EXPIRED_TEXT) fail(`an expired tap edited the message to "${fake.edits.at(-1)?.text ?? "nothing"}"`);
    if ((await rulesNow()).some((r) => r.text === EXPIRED_RULE_TEXT)) fail("an expired tap added the rule");

    console.log("  pause, then delete, the saved rule by tap");
    const [added] = await rulesNow();
    if (!added) return fail("there is no saved rule to pause");
    await ask("pause that rule", { kind: "set_rule_enabled", ruleId: added.id, ruleText: added.text, enabled: false }, ADMIN);
    const toPause = fake.buttons.at(-1);
    if (!toPause) return fail("no pause proposal");
    await tap(toPause.save, ADMIN, toPause.messageId);
    if ((await rulesNow())[0]?.enabled !== false) fail("Save on a pause did not pause the rule");
    await ask("delete that rule", { kind: "delete_rule", ruleId: added.id, ruleText: added.text }, ADMIN);
    const toDelete = fake.buttons.at(-1);
    if (!toDelete) return fail("no delete proposal");
    await tap(toDelete.save, ADMIN, toDelete.messageId);
    if ((await rulesNow()).length > 0) fail("Save on a delete left the rule");
    await page.goto(rulesTab, { waitUntil: "domcontentloaded" });
    // The table must have rendered (its footer) before "gone" means anything.
    await page.getByText(/^Showing \d+ of \d+/).first().waitFor({ timeout: BANNER_TIMEOUT_MS }).catch(() => fail("the Rules tab did not render after the delete"));
    if (await page.getByText(RULE_TEXT, { exact: true }).count()) fail("the Rules tab still shows the rule deleted from Telegram");
  } finally {
    // Leave the demo treasury as found: our rules and pending actions gone, its own group link back.
    for (const rule of await rulesNow()) await rules.remove(demo.id, rule.id);
    await db.delete(telegramActions).where(eq(telegramActions.chatId, ACTIONS_CHAT.id));
    await telegram.unlink(demo.id);
    if (previousLink) await telegram.link({ treasuryId: demo.id, chatId: previousLink.chatId, chatTitle: previousLink.chatTitle, now: previousLink.linkedAt });
  }
}

async function multiTreasuryFlow(page: Page, { db, treasuries, telegram, fail }: Parts, squad: WatchedTreasury) {
  console.log("multi-treasury: a fake group that follows the demo treasury and the e2e Squad's vault");
  const demo = await treasuries.get(DEMO_VAULT, "devnet");
  if (!demo) return fail("the devnet demo treasury is not watched in this database");
  if (demo.id === squad.id) return fail("the demo treasury and the e2e Squad's vault are the same treasury");
  const rules = new RuleRepository(db);
  const ruleOn = async (treasuryId: string) => (await rules.listByTreasury(treasuryId)).filter((r) => r.text === MULTI_RULE_TEXT);
  if ((await ruleOn(demo.id)).length + (await ruleOn(squad.id)).length > 0) return fail("a rule from an earlier run is still on a treasury: remove it first");

  // A treasury has one group: whatever each had is put back at the end.
  const previous = [await telegram.findByTreasury(demo.id), await telegram.findByTreasury(squad.id)];
  const fake = fakeTelegram();
  const clock = Date.now();
  const work: Promise<void>[] = [];
  const squadName = treasuryLabel(squad);
  const demoName = treasuryLabel(demo);
  const handleMessage = createMessageHandler({
    bot: BOT,
    api: fake.api,
    telegram,
    treasuries,
    // Thresh stand-in: with two treasuries in the question it can't tell (the Squad's first); with one it proposes the rule for it.
    ask: async (question) =>
      question.treasuries.length > 1
        ? { choose: [squad.id, demo.id] }
        : { text: "Here you go.", actions: [stableProposal(MULTI_RULE_TEXT, 42)], notes: [], changeRequested: true, treasuryId: question.treasuries[0].id },
    limiter: createChatLimiter({ now: () => clock }),
    now: () => clock,
    background: (w) => work.push(w),
  });
  const handleCallback = createCallbackHandler({
    api: fake.api,
    telegram,
    treasuries,
    execute: (target, action) =>
      executeAction({ manage: { treasuries, rules, snapshot: noSnapshot }, treasuries, draftVote: async () => ({ status: "refused", reason: "the e2e never drafts a vote" }) }, target, action),
    resume: handleMessage.resume,
    now: () => clock,
    background: (w) => work.push(w),
  });
  const settle = async () => void (await Promise.all(work.splice(0)));

  try {
    await telegram.link({ treasuryId: demo.id, chatId: MULTI_CHAT.id, chatTitle: MULTI_CHAT.title, now: new Date(clock) });
    await telegram.link({ treasuryId: squad.id, chatId: MULTI_CHAT.id, chatTitle: MULTI_CHAT.title, now: new Date(clock + 1000) });
    const followed = (await telegram.listByChat(MULTI_CHAT.id)).map((l) => l.treasuryId);
    if (followed.length !== 2 || !followed.includes(demo.id) || !followed.includes(squad.id)) fail(`the group follows ${followed.length} treasuries after two links`);

    console.log("  an ambiguous request shows one button per treasury and saves nothing");
    const question: IncomingMessage = {
      chatId: MULTI_CHAT.id,
      chatKind: "supergroup",
      chatTitle: MULTI_CHAT.title,
      messageId: 300,
      from: ADMIN,
      text: `@${BOT.username} ${MULTI_RULE_TEXT}`,
      entities: [{ type: "mention", offset: 0, length: BOT.username.length + 1 }],
    };
    await handleMessage(question);
    await settle();
    const asked = fake.choices.at(-1);
    if (!asked) return fail("an ambiguous request showed no treasury buttons");
    if (asked.text !== CHOOSE_TREASURY_LINE) fail(`the buttons' message reads "${asked.text}"`);
    if (asked.labels.join(" | ") !== [squadName, demoName].join(" | ")) fail(`the buttons read "${asked.labels.join(" | ")}", expected "${squadName} | ${demoName}" (most likely first)`);
    if (fake.buttons.length > 0 || (await ruleOn(squad.id)).length + (await ruleOn(demo.id)).length > 0) fail("an ambiguous request proposed or saved something");

    console.log("  picking the Squad's treasury leads to Save and Cancel for it, named in the first line");
    const squadButton = asked.data[asked.labels.indexOf(squadName)];
    if (parsePickData(squadButton)?.position !== 0) fail(`the Squad's button carries "${squadButton}", not the first treasury of the stored list`);
    // The question is read back from the database (telegram_choices), as Telegram sends nothing but the button.
    await handleCallback({ id: "pick-1", chatId: MULTI_CHAT.id, messageId: asked.messageId, data: squadButton, from: ADMIN });
    await settle();
    if (fake.edits.at(-1)?.text !== `Asking about ${squadName}.`) fail(`the buttons' message became "${fake.edits.at(-1)?.text ?? "nothing"}"`);
    const proposal = fake.buttons.at(-1);
    if (!proposal?.text.startsWith(`[${squadName}]\nAdd this rule?\n"${MULTI_RULE_TEXT}"`)) fail(`the proposal reads "${proposal?.text ?? "nothing"}"`);
    if ((await ruleOn(squad.id)).length > 0) fail("the rule was saved before anyone tapped Save");
    if (!proposal) return fail("no proposal to tap");

    console.log("  Save adds the rule to the Squad's treasury only, and its Rules tab shows it");
    await handleCallback({ id: "save-1", chatId: MULTI_CHAT.id, messageId: proposal.messageId, data: proposal.save, from: OTHER_ADMIN });
    await settle();
    if ((await ruleOn(squad.id)).length !== 1) fail(`after Save the Squad's treasury has ${(await ruleOn(squad.id)).length} such rules`);
    if ((await ruleOn(demo.id)).length !== 0) fail("Save put the rule on the other treasury of the group");
    if (fake.edits.at(-1)?.text !== `[${squadName}]\nSaved by Noor Ali\nAdded: "${MULTI_RULE_TEXT}"`) fail(`the message was edited to "${fake.edits.at(-1)?.text ?? "nothing"}"`);
    await page.goto(new URL(`/t/${squad.address}/rules?network=devnet`, baseUrl).href, { waitUntil: "domcontentloaded" });
    await page.getByText(MULTI_RULE_TEXT, { exact: true }).first().waitFor({ timeout: BANNER_TIMEOUT_MS }).catch(() => fail("the Squad's Rules tab does not show the rule saved from Telegram"));
    await shot(page, "rules-after-telegram-pick");
    await page.goto(new URL(`/t/${DEMO_VAULT}/rules?network=devnet`, baseUrl).href, { waitUntil: "domcontentloaded" });
    await page.getByText(/^Showing \d+ of \d+/).first().waitFor({ timeout: BANNER_TIMEOUT_MS }).catch(() => fail("the demo treasury's Rules tab did not render"));
    if (await page.getByText(MULTI_RULE_TEXT, { exact: true }).count()) fail("the demo treasury's Rules tab shows the rule saved for the Squad's treasury");
  } finally {
    for (const treasuryId of [demo.id, squad.id]) for (const rule of await ruleOn(treasuryId)) await rules.remove(treasuryId, rule.id);
    await db.delete(telegramActions).where(eq(telegramActions.chatId, MULTI_CHAT.id));
    await db.delete(telegramChoices).where(eq(telegramChoices.chatId, MULTI_CHAT.id));
    await telegram.unlink(demo.id);
    await telegram.unlink(squad.id);
    for (const link of previous) if (link) await telegram.link({ treasuryId: link.treasuryId, chatId: link.chatId, chatTitle: link.chatTitle, now: link.linkedAt });
  }
}

async function main() {
  if (!baseUrl) throw new Error("usage: pnpm e2e:telegram <server URL, e.g. http://localhost:3500> [--shots=<dir>]");
  const db = createServerDb();
  const treasuries = new TreasuryRepository(db);
  const telegram = new TelegramRepository(db);
  const problems: string[] = [];
  const fail = (message: string) => {
    problems.push(message);
    console.log(`  FAIL ${message}`);
  };

  const { multisig, vault, member } = e2eSquad();
  const existing = await treasuries.get(vault, "devnet");
  const treasury = existing ?? (await treasuries.watch({ address: vault, network: "devnet", kind: "squads_vault", multisigAddress: multisig, label: defaultLabel(vault) }));
  // A group the treasury was really linked to is put back at the end (a treasury has one link).
  const jitoLink = await telegram.findByTreasury(treasury.id);
  console.log(`groups linked in this database: ${(await db.select().from(telegramLinks)).length}; the e2e treasury ${jitoLink ? "had a link (restored at the end)" : "had none"}`);
  await telegram.unlink(treasury.id);

  // The bot's own handler, with a fake Telegram: what it would send is kept here.
  const sent: string[] = [];
  const handle = createMessageHandler({
    bot: BOT,
    api: { ...fakeTelegram().api, sendMessage: async (_chat, text) => void sent.push(text) },
    telegram,
    treasuries,
    ask: async () => ({ text: "unused", actions: [], notes: [], changeRequested: false }),
    limiter: createChatLimiter({ now: Date.now }),
    now: Date.now,
  });

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message.split("\n")[0]));
    page.on("console", (message) => {
      if (message.type() === "error") pageErrors.push(`console: ${message.text().split("\n")[0].slice(0, 160)}`);
    });

    const alertsTab = new URL(`/t/${vault}/alerts?network=devnet`, baseUrl).href;
    console.log("logged out");
    await page.goto(alertsTab, { waitUntil: "domcontentloaded" });
    await banner(page, "locked").waitFor({ timeout: BANNER_TIMEOUT_MS });
    if (await page.getByTestId("link-code").count()) fail("logged out: a link code is shown");
    console.log(`  ${(await banner(page, "locked").innerText()).replace(/\s+/g, " ")}`);
    await shot(page, "alerts-logged-out");

    console.log("unlinked (logged in as the member)");
    await logInAs(context, baseUrl, member);
    await page.goto(alertsTab, { waitUntil: "domcontentloaded" });
    await banner(page, "ready").waitFor({ timeout: BANNER_TIMEOUT_MS });
    const command = (await page.getByTestId("link-code").innerText()).trim();
    const code = command.replace("/link ", "");
    if (!/^\/link [A-Z0-9]{4}-\d{4}$/.test(command)) fail(`the fallback is "${command}", not "/link XXXX-0000"`);
    const href = (await page.getByTestId("add-to-telegram").getAttribute("href")) ?? "";
    if (href !== `https://t.me/thresh_treasury_bot?startgroup=${code}`) fail(`the deep link is "${href}", not the bot's startgroup link with ${code}`);
    const countdown = (await page.getByTestId("link-countdown").innerText()).trim();
    const match = /^one use · expires in (\d{1,2}):(\d\d)$/.exec(countdown);
    const seconds = match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
    // Ten minutes from issue; a slow page load may have used up a little of it.
    if (!match) fail(`the countdown reads "${countdown}"`);
    else if (seconds > 600 || seconds < 540) fail(`the countdown starts at ${countdown}, expected 10:00 down to 9:00`);
    console.log(`  fallback ${command}; countdown ${countdown}; deep link ok`);
    await page.getByTestId("telegram-banner").getByRole("button", { name: "Copy", exact: true }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    if (copied !== command) fail(`Copy put "${copied}" on the clipboard`);
    await shot(page, "alerts-unlinked");

    console.log("a group sends the code");
    await handle({ chatId: FIXTURE_CHAT.id, chatKind: "supergroup", chatTitle: FIXTURE_CHAT.title, messageId: 1, text: command, entities: [] });
    if (!sent[0]?.startsWith("Linked to ")) fail(`the bot answered "${sent[0] ?? "nothing"}"`);
    console.log(`  bot said: ${sent[0]}`);
    await handle({ chatId: FIXTURE_CHAT.id, chatKind: "supergroup", chatTitle: FIXTURE_CHAT.title, messageId: 2, text: command, entities: [] });
    if (sent[1] === undefined || sent[1].startsWith("Linked")) fail("the same code worked twice");

    console.log("linked");
    await banner(page, "linked").waitFor({ timeout: LINKED_TIMEOUT_MS });
    const title = (await page.getByTestId("linked-title").innerText()).trim();
    if (title !== `Linked to ${FIXTURE_CHAT.title}`) fail(`the linked title reads "${title}"`);
    if (!(await page.getByTestId("unlink-telegram").count())) fail("no Unlink button");
    await shot(page, "alerts-linked");

    console.log("unlink");
    await page.getByTestId("unlink-telegram").click();
    await banner(page, "ready").waitFor({ timeout: BANNER_TIMEOUT_MS });
    const fresh = (await page.getByTestId("link-code").innerText()).trim();
    if (fresh === command) fail("a used code was shown again after Unlink");
    if (await telegram.findByTreasury(treasury.id)) fail("the link is still in the database after Unlink");

    console.log("unwatched treasury");
    await page.goto(new URL(`/t/${UNWATCHED}/alerts`, baseUrl).href, { waitUntil: "domcontentloaded" });
    await banner(page, "unwatched").waitFor({ timeout: BANNER_TIMEOUT_MS });
    console.log(`  ${(await banner(page, "unwatched").innerText()).replace(/\s+/g, " ")}`);
    await shot(page, "alerts-unwatched");

    await actionsFlow(page, { db, treasuries, telegram, fail });
    await multiTreasuryFlow(page, { db, treasuries, telegram, fail }, treasury);

    if (await page.locator("[data-nextjs-dialog-content], [data-nextjs-dialog-body], [data-nextjs-dialog-overlay], nextjs-portal [role=dialog]").count()) {
      fail("a Next error overlay is showing");
    }
    if (pageErrors.length) fail(`page errors: ${pageErrors.join(" | ")}`);
    await context.close();
  } finally {
    await browser.close();
    // Leave the database as found: no fixture link, no leftover codes, no fixture treasury.
    await telegram.unlink(treasury.id);
    await db.delete(linkCodes).where(eq(linkCodes.treasuryId, treasury.id));
    if (!existing) await treasuries.remove(treasury.address, "devnet");
    else if (jitoLink) await telegram.link({ treasuryId: treasury.id, chatId: jitoLink.chatId, chatTitle: jitoLink.chatTitle, now: jitoLink.linkedAt });
  }
  if (problems.length) throw new Error(`\n  ${problems.join("\n  ")}`);
  console.log("e2e:telegram passed");
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});
