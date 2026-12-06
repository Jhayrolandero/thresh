/**
 * Real devnet check of voting from Thresh (pnpm e2e:vote <dev server URL>), through the app itself
 * in headless Chrome (playwright-core) with the e2e test wallet signing in Node:
 *   0. setup, once and reused: a devnet test Squad set up like the demo one (Thresh's devnet key with
 *      Propose only, plus a test member with every permission; threshold 1; no config authority). The
 *      member key is .keys/e2e-vote-member.json (gitignored, 0600), the Squad goes into .env as
 *      E2E_VOTE_MULTISIG. Thresh's devnet proposer pays the Squad's rent and tops up the vault and the
 *      member with devnet SOL. Its vault is watched (devnet) with one broken rule for the run.
 *   1. Thresh drafts a vote for that rule through draftVote (the database store), as the watch loop does
 *   2. logged out, the vote page shows "Log in with a member wallet to vote"
 *   3. the member logs in (Sign In With Solana); the Rules card shows the vote panel
 *   4. on the vote page: Approve, review the simulated transaction, sign with the wallet: the server
 *      sends it, the page shows the confirmed signature and 1 of 1; read back on chain
 *   5. Execute the same way from the Rules card (the stand-in transfer runs): the proposal reads
 *      Executed and the card keeps its confirmed transaction link
 * Devnet only: never touches mainnet. The test treasury (its rule and draft) is removed from the
 * database before and after (--keep leaves it). Screenshots go to .qa/vote (or --shots=<dir>).
 * Prints addresses and signatures only: never a key or the RPC URL.
 * Run: pnpm e2e:vote http://localhost:3217 [--keep] [--shots=<dir>]
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { neon } from "@neondatabase/serverless";
import * as multisig from "@sqds/multisig";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/neon-http";
import { chromium, devices, type Browser, type Page } from "playwright-core";

import { RuleRepository } from "@/features/rules/data/rule-repository";
import { allOf, metric } from "@/features/rules/domain/check";
import * as schema from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { draftVote } from "@/features/vote-drafts/application/draft-vote";
import { readDraftDestination, readProposerSecret } from "@/features/vote-drafts/data/draft-env";
import { SquadDraftRepository } from "@/features/vote-drafts/data/squad-draft-repository";
import { createDraftSender, createSquadsReader, proposerKeypair } from "@/features/vote-drafts/data/squads-chain";
import { readVoteState } from "@/features/vote-drafts/data/vote-chain";
import { explorerAddressUrl, explorerTxUrl } from "@/features/vote-drafts/domain/vote-draft";
import { LOGGED_OUT_LINE } from "@/features/vote-drafts/domain/vote-rights";
import { browseRefOrigin, walletBrowseLinks } from "@/features/auth/domain/wallet-browse";

import { TEST_WALLET_NAME, installTestWallet, logInAs, loadKeypair } from "./e2e-wallet";

config({ quiet: true });

const NETWORK = "devnet" as const;
const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const MEMBER_KEY_PATH = resolve(".keys/e2e-vote-member.json");
const ENV_PATH = resolve(".env");
const PAGE_TIMEOUT_MS = 120_000;
const SEND_TIMEOUT_MS = 90_000;
const SETTLE_MS = 700;
const RULE_TEXT = "Keep SOL under 40% of the treasury";
const VAULT_LAMPORTS = 30_000_000;
const MEMBER_LAMPORTS = 20_000_000;

const args = process.argv.slice(2);
const baseUrl = args.find((a) => !a.startsWith("--"));
const keep = args.includes("--keep");
const shotsDir = args.find((a) => a.startsWith("--shots="))?.slice("--shots=".length) ?? ".qa/vote";

let rpcUrl = "";
const safe = (text: string) => (rpcUrl ? text.split(rpcUrl).join("<rpc>") : text);
function fail(message: string): never {
  throw new Error(message);
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(SETTLE_MS);
  mkdirSync(shotsDir, { recursive: true });
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  console.log(`  screenshot: ${path}`);
}

function loadOrCreateMember(): Keypair {
  if (existsSync(MEMBER_KEY_PATH)) return loadKeypair(MEMBER_KEY_PATH);
  const member = Keypair.generate();
  mkdirSync(dirname(MEMBER_KEY_PATH), { recursive: true });
  writeFileSync(MEMBER_KEY_PATH, JSON.stringify(Array.from(member.secretKey)), { mode: 0o600 });
  chmodSync(MEMBER_KEY_PATH, 0o600);
  console.log("made the vote member keypair:", member.publicKey.toBase58());
  return member;
}

function writeEnvValue(name: string, value: string) {
  const text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  writeFileSync(ENV_PATH, pattern.test(text) ? text.replace(pattern, () => line) : `${text}${text.endsWith("\n") || text === "" ? "" : "\n"}${line}\n`);
}

async function topUp(connection: Connection, payer: Keypair, to: PublicKey, lamports: number) {
  const balance = await connection.getBalance(to);
  if (balance >= lamports) return;
  await sendAndConfirmTransaction(connection, new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports: lamports - balance })), [payer]);
}

/** The devnet test Squad: Thresh Propose only, the member everything, threshold 1. Reused when E2E_VOTE_MULTISIG already is one. */
async function ensureSquad(connection: Connection, proposer: Keypair, member: Keypair): Promise<string> {
  const existing = process.env.E2E_VOTE_MULTISIG?.trim();
  if (existing) {
    const state = await createSquadsReader(connection).readMultisig(existing);
    const ok = state?.members.some((m) => m.key === member.publicKey.toBase58() && m.permissions === 7) && state.members.some((m) => m.key === proposer.publicKey.toBase58() && m.permissions === 1);
    if (ok) {
      console.log(`test Squad (reused): ${existing}`);
      return existing;
    }
  }
  const createKey = Keypair.generate();
  const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey });
  const programConfig = await multisig.accounts.ProgramConfig.fromAccountAddress(connection, multisig.getProgramConfigPda({})[0]);
  const signature = await multisig.rpc.multisigCreateV2({
    connection,
    treasury: programConfig.treasury,
    createKey,
    creator: proposer,
    multisigPda,
    configAuthority: null,
    threshold: 1,
    members: [
      { key: proposer.publicKey, permissions: multisig.types.Permissions.fromPermissions([multisig.types.Permission.Initiate]) },
      { key: member.publicKey, permissions: multisig.types.Permissions.all() },
    ],
    timeLock: 0,
    rentCollector: null,
    sendOptions: { skipPreflight: false },
  });
  const latest = await connection.getLatestBlockhash();
  await connection.confirmTransaction({ signature, ...latest }, "confirmed");
  const address = multisigPda.toBase58();
  writeEnvValue("E2E_VOTE_MULTISIG", address);
  console.log(`test Squad created: ${address}  ${explorerTxUrl(signature, NETWORK)}`);
  return address;
}

async function main() {
  if (!baseUrl) fail("usage: pnpm e2e:vote <dev server URL, e.g. http://localhost:3217> [--keep] [--shots=<dir>]");
  const secret = readProposerSecret(NETWORK);
  if (!secret) fail("THRESH_PROPOSER_SECRET is not set: it pays for the devnet test Squad and drafts the vote");
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) fail("DATABASE_URL is not set");
  rpcUrl = readSolanaRpcUrl(NETWORK);
  const connection = new Connection(rpcUrl, "confirmed");
  const proposer = proposerKeypair(secret);
  const member = loadOrCreateMember();

  console.log(`cluster: ${NETWORK}`);
  console.log(`member: ${member.publicKey.toBase58()}`);
  const multisigAddress = await ensureSquad(connection, proposer, member);
  const vault = deriveSquadsVault(multisigAddress, 0);
  console.log(`vault 0: ${vault}  ${explorerAddressUrl(vault, NETWORK)}`);
  await topUp(connection, proposer, new PublicKey(vault), VAULT_LAMPORTS);
  await topUp(connection, proposer, member.publicKey, MEMBER_LAMPORTS);

  const db = drizzle(neon(databaseUrl), { schema });
  const treasuries = new TreasuryRepository(db);
  const cleanup = () => treasuries.remove(vault, NETWORK);
  await cleanup();

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || DEFAULT_CHROME, headless: true });
  const pageErrors: string[] = [];
  try {
    // 1. Watched, with one rule that is broken (the vault holds only SOL), and Thresh's draft for it.
    const treasury = await treasuries.watch({ address: vault, network: NETWORK, kind: "squads_vault", multisigAddress, label: "E2E vote Squad" });
    const [rule] = await new RuleRepository(db).add(treasury.id, [{ text: RULE_TEXT, check: allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 40 })), addedBy: "you" }]);
    const outcome = await draftVote(
      { reader: createSquadsReader(connection), sender: createDraftSender(connection, proposer), store: new SquadDraftRepository(db), destination: readDraftDestination() },
      { id: treasury.id, network: NETWORK, address: vault, multisig: multisigAddress },
      { ruleId: rule.id, ruleText: RULE_TEXT, now: "SOL 100%", shareCap: null },
    );
    if (outcome.status !== "drafted" || !outcome.draft.draftId) fail(`draft: ${outcome.status === "refused" ? outcome.reason : outcome.status}`);
    const { draft } = outcome;
    const draftId = draft.draftId as string;
    console.log(`[1 drafted by Thresh] proposal #${draft.transactionIndex}  ${draft.explorerUrl}`);
    console.log(`    draft id ${draftId}; ${draft.proposal?.approvals ?? "?"} of ${draft.threshold} approvals`);
    const votePath = `/t/${vault}/votes/${draftId}?network=${NETWORK}`;

    // 2. Logged out.
    const visitor = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    const outPage = await visitor.newPage();
    await outPage.goto(new URL(votePath, baseUrl).href, { timeout: PAGE_TIMEOUT_MS });
    await outPage.locator("[data-vote-logged-out]").waitFor({ timeout: PAGE_TIMEOUT_MS });
    if (!(await outPage.locator("[data-vote-logged-out]").innerText()).includes(LOGGED_OUT_LINE)) fail("logged out: the panel does not ask for a member wallet");
    console.log(`[2 logged out] the vote page says "${LOGGED_OUT_LINE}"`);
    await shot(outPage, "1-vote-page-logged-out");
    if ((await outPage.locator("[data-wallet-browse]").count()) > 0) fail("desktop: the page offers the wallet browser links");
    await visitor.close();

    // 2b. An iPhone with no wallet: the vote page and the login dialog offer "Open in Phantom" and "Open in Solflare".
    await phoneWithoutWallet(browser, baseUrl, votePath);

    // 3. Logged in as the member: the Rules card shows the panel.
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    await installTestWallet(context, { current: member });
    await logInAs(context, baseUrl, member);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.name));
    await page.goto(new URL(`/t/${vault}/rules?network=${NETWORK}`, baseUrl).href, { timeout: PAGE_TIMEOUT_MS });
    const cardPanel = page.locator("[data-proposal-card] [data-vote-panel]");
    await cardPanel.locator("[data-vote-action=approve]").waitFor({ timeout: PAGE_TIMEOUT_MS });
    if (await cardPanel.locator("[data-vote-action=approve]").isDisabled()) fail("Rules card: Approve is disabled for the member");
    console.log(`[3 Rules card] the vote panel shows for ${member.publicKey.toBase58()}: ${(await cardPanel.locator("[data-vote-approvals]").innerText()).trim()} approvals, Approve enabled`);
    await cardPanel.scrollIntoViewIfNeeded();
    await shot(page, "2-rules-card-vote-panel");

    // 3b. Log out and back in from the header, with no reload: the card follows the session each time.
    await headerLogOutIn(page, cardPanel, member, "3b Rules card");

    // 4. Approve on the vote page.
    await page.goto(new URL(votePath, baseUrl).href, { timeout: PAGE_TIMEOUT_MS });
    const panel = page.locator("[data-vote-page] [data-vote-panel]");
    await panel.locator("[data-vote-action=approve]").waitFor({ timeout: PAGE_TIMEOUT_MS });
    console.log(`[4 vote page] ${(await page.locator("[data-vote-effect]").innerText()).trim()}; ${(await panel.locator("[data-vote-approvals]").innerText()).trim()}`);
    // The vote page's panel starts from server props: it follows the header too.
    await headerLogOutIn(page, panel, member, "4 vote page");
    await shot(page, "3-vote-page-member");
    const approve = await act(page, panel, "approve");
    const state = await readVoteState(connection, multisigAddress, draft.transactionIndex);
    console.log(`    page reads ${approve.count}; on chain: ${state.proposal?.status}, approved by ${state.proposal?.approvedBy.join(", ")}`);
    if (!state.proposal?.approvedBy.includes(member.publicKey.toBase58())) fail("the member's approval is not on chain");
    if (approve.count !== `${state.proposal.approvedBy.length} of ${state.multisig?.threshold} approved`) fail(`the page reads ${approve.count}, the chain ${state.proposal.approvedBy.length}`);

    // 5. Execute from the Rules card (threshold 1 is met): the card keeps its confirmed link after the vote closes.
    await page.goto(new URL(`/t/${vault}/rules?network=${NETWORK}`, baseUrl).href, { timeout: PAGE_TIMEOUT_MS });
    await cardPanel.locator("[data-vote-action=execute]").waitFor({ timeout: PAGE_TIMEOUT_MS });
    const executed = await act(page, cardPanel, "execute");
    await page.waitForTimeout(3000);
    if (!(await cardPanel.locator("[data-vote-tx]").isVisible())) fail("Rules card: the transaction link went away after Execute");
    const after = await readVoteState(connection, multisigAddress, draft.transactionIndex);
    console.log(`    on chain after execute: ${after.proposal?.status} (${executed.signature})`);
    if (after.proposal?.status !== "Executed") fail(`expected Executed, got ${after.proposal?.status}`);
    if (pageErrors.length) fail(`page errors: ${pageErrors.join(", ")}`);
    console.log("PASS");
  } finally {
    await browser.close();
    if (!keep) console.log(`cleanup: test treasury ${(await cleanup()) ? "removed" : "was not saved"}`);
  }
}

/**
 * iPhone Safari (Playwright's iPhone 15 profile: user agent, touch, viewport), logged out, no wallet.
 * The vote panel and the Connect wallet dialog must link to Phantom's and Solflare's browse deep
 * links for this vote page, ref'd by APP_BASE_URL's origin or the page's. The hrefs are drawn onto
 * the screenshots so they can be checked by eye.
 */
async function phoneWithoutWallet(browser: Browser, baseUrl: string, votePath: string) {
  const phone = await browser.newContext({ ...devices["iPhone 15"] });
  const page = await phone.newPage();
  const pageUrl = new URL(votePath, baseUrl).href;
  const expected = walletBrowseLinks(pageUrl, browseRefOrigin(process.env.APP_BASE_URL, new URL(baseUrl).origin));
  await page.goto(pageUrl, { timeout: PAGE_TIMEOUT_MS });
  const panel = page.locator("[data-vote-page] [data-vote-panel]");
  const check = async (scope: ReturnType<Page["locator"]>, where: string) => {
    await scope.locator("[data-wallet-browse=phantom]").waitFor({ timeout: PAGE_TIMEOUT_MS });
    for (const link of expected) {
      const anchor = scope.locator(`[data-wallet-browse=${link.wallet}]`);
      const [href, text] = [await anchor.getAttribute("href"), (await anchor.innerText()).trim()];
      if (href !== link.href || text !== link.label) fail(`iPhone ${where}: ${link.wallet} is "${text}" -> ${href}, expected "${link.label}" -> ${link.href}`);
      console.log(`[2b iPhone ${where}] ${text}: ${href}`);
    }
  };
  const drawHrefs = (scope: string) =>
    page.evaluate((selector) => {
      const box = document.createElement("pre");
      box.setAttribute("data-e2e-hrefs", "");
      box.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99;margin:0;padding:8px;font:10px/1.35 monospace;white-space:pre-wrap;word-break:break-all;background:#000c;color:#9f9;";
      box.textContent = [...document.querySelectorAll<HTMLAnchorElement>(`${selector} [data-wallet-browse]`)].map((a) => `${a.innerText.trim()} -> ${a.href}`).join("\n");
      document.body.append(box);
    }, scope);
  const removeHrefs = () => page.evaluate(() => document.querySelectorAll("[data-e2e-hrefs]").forEach((el) => el.remove()));

  await check(panel, "vote page");
  await panel.locator("[data-open-in-wallet]").scrollIntoViewIfNeeded();
  await drawHrefs("[data-vote-page] [data-vote-panel]");
  await shot(page, "1b-iphone-vote-page-open-in-wallet");
  await removeHrefs();

  await page.locator("header").getByRole("button", { name: "Connect wallet", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await check(dialog, "login dialog");
  await drawHrefs("[role=dialog]");
  await shot(page, "1c-iphone-login-dialog-open-in-wallet");

  // The proposal cards keep only the dialog's links: the panel offers them on the vote page.
  await page.goto(new URL(votePath.replace(/votes\/[^?]+/, "rules"), baseUrl).href, { timeout: PAGE_TIMEOUT_MS });
  await page.locator("[data-proposal-card] [data-vote-panel] [data-vote-logged-out]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  if ((await page.locator("[data-proposal-card] [data-wallet-browse]").count()) > 0) fail("iPhone Rules card: the card panel offers the wallet browser links");
  console.log("[2b iPhone Rules card] no wallet links in the card panel (the dialog has them)");
  await phone.close();
}

/**
 * Logs out from the header menu, checks the panel asks for a member wallet, logs back in with the
 * header's Connect wallet button and checks the panel votes as the member again: all in the same
 * document (a reload would hide a panel that keeps its old session).
 */
async function headerLogOutIn(page: Page, panel: ReturnType<Page["locator"]>, member: Keypair, step: string) {
  await page.evaluate(() => Object.assign(window, { __sameDocument: true }));
  await page.locator("button[aria-haspopup=menu][data-wallet]").click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await panel.locator("[data-vote-logged-out]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  console.log(`[${step}] header Log out: the panel asks for a member wallet`);
  await page.locator("header").getByRole("button", { name: "Connect wallet", exact: true }).first().click();
  await page.getByRole("radio", { name: new RegExp(TEST_WALLET_NAME) }).click();
  await panel.locator("[data-vote-action=approve]").waitFor({ timeout: PAGE_TIMEOUT_MS });
  if (await panel.locator("[data-vote-action=approve]").isDisabled()) fail(`${step}: after the header login, Approve is disabled for the member`);
  // The card no longer says "Voting as <wallet>": a member sees their buttons and no login prompt.
  if ((await panel.locator("[data-vote-logged-out]").count()) > 0) fail(`${step}: after the header login, the panel still asks for a member wallet`);
  if (!(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument))) fail(`${step}: the page reloaded during log out/in`);
  console.log(`[${step}] header Connect wallet: ${shortenAddress(member.publicKey.toBase58())} votes again, Approve enabled, same document`);
}

/** One action through the panel: click it, check the simulated review, sign with the test wallet, wait for the confirmed signature. */
async function act(page: Page, panel: ReturnType<Page["locator"]>, action: "approve" | "execute") {
  await panel.locator(`[data-vote-action=${action}]`).click();
  const review = panel.locator("[data-vote-review]");
  await review.waitFor({ timeout: PAGE_TIMEOUT_MS });
  if ((await review.getAttribute("data-simulation")) !== "ok") fail(`${action}: simulation failed: ${await review.innerText()}`);
  console.log(`    review: ${(await review.innerText()).split("\n").filter((l) => l.trim()).slice(1, 3).join(" · ")}`);
  await shot(page, `${action === "approve" ? "4" : "6"}-${action}-review`);
  await panel.locator("[data-vote-sign]").click();
  const done = panel.locator("[data-vote-done]");
  const error = panel.locator("[data-vote-error]");
  await Promise.race([done.waitFor({ timeout: SEND_TIMEOUT_MS }), error.waitFor({ timeout: SEND_TIMEOUT_MS })]);
  if (await error.isVisible()) fail(`${action}: ${await error.innerText()}`);
  const href = (await panel.locator("[data-vote-tx]").getAttribute("href")) ?? "";
  const signature = /\/tx\/([1-9A-HJ-NP-Za-km-z]+)/.exec(href)?.[1] ?? fail(`${action}: no transaction link`);
  await page.waitForTimeout(SETTLE_MS);
  // A finished card (Done) shows no votes: the count is only read while it has them.
  const counter = panel.locator("[data-vote-approvals]");
  const count = (await counter.count()) > 0 ? (await counter.innerText()).trim() : "";
  console.log(`[${action === "approve" ? "4" : "5"} ${action} confirmed] ${signature}  ${href}`);
  await shot(page, `${action === "approve" ? "5" : "7"}-${action}-confirmed`);
  return { signature, count };
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${safe(error instanceof Error ? error.message : String(error))}`);
  process.exit(1);
});
