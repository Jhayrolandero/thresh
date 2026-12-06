# Brief: Treasury Steward (placeholder name)

Size: light · Stage 1 · Status: approved by the user on 2026-12-04 ("looks good let's build"), with the open items below still to confirm · Last edit 2026-12-06 (picking between rules with buttons; proposal messages keep their text; voting from Telegram and the web; phones open the vote in a wallet's browser)

Source tags: **user** = you decided it (date) · **hackathon** = the Long Tail listing · **our choice** = agreed in the sketch rounds · **to confirm** = my suggestion, not approved yet.

## Problem
Small groups (DAOs, studios, grant committees) keep shared money in a Squads multisig on Solana. Nobody watches it between votes: payments go out, prices move, a coin grows too big a share, and members find out late. (our choice, pitched 2026-12-03)

## What it is
An AI agent that watches one Squads treasury, explains what changed using CoinGecko data, and drafts fixes that members vote on in Squads. The agent never moves money. (user, 2026-12-03)

## MVP scope (user, 2026-12-04)
1. **Watch a treasury.** Paste a treasury address. Anyone can watch, logged in or not (user, 2026-12-05). The agent reads balances from CoinGecko and suggests starter rules. Adding them needs a member wallet (see "Wallet login and edit rights").
2. **Explain payments out.** Each new payment out gets a short explanation: what, how much, to whom, and whether that address was paid before.
3. **Price moves + news.** A big move in a held coin is explained with CoinGecko price data and CoinGecko news.
4. **Rule breaks + draft fix.** When a rule breaks, the agent drafts a Squads proposal on devnet for members to vote on. ~~The vote happens in Squads.~~ Members vote from Thresh too, signing with their own wallet, or in Squads (user, 2026-12-05; see "Voting from Telegram and the web"). On mainnet too, where Thresh is a propose-only member of the Squad: the vote is a Jupiter swap inside the vault (user, 2026-12-04; see "Mainnet votes").
5. **Telegram: alerts + chat.** A treasury is linked to a Telegram group. The bot posts the alerts above and answers members' questions in the group.

## Not in the MVP
- ~~Connect wallet (user, 2026-12-04).~~ Replaced (user, 2026-12-04, wallet-login brief): Connect Wallet and Sign In With Solana are in scope; see "Wallet login and edit rights".
- Learning monthly spending (capability 2) and watching big holders (capability 5) (user, 2026-12-04). So the dashboard drops the runway tile, the big-holders tile, the BONK-holders rule and holder timeline items (user, 2026-12-04).
- Payments from chat, sub-vaults, member/threshold guard, time locks (our choice: later).
- ~~Real swaps or any mainnet transaction (user, 2026-12-04).~~ Replaced the same day (user, 2026-12-04): Thresh drafts mainnet votes, and the vote is a swap inside the vault. Still out: anything that moves money out of the vault (send, pay, bridge, withdraw), and Thresh approving or executing a vote (user, 2026-12-04).

## Screens (design source: high-fidelity boards on the canvas, user 2026-12-04)
Canvas: https://claude.ai/artifact/Qft1wke5FpgfCpmvuuxA23
- **Log in** (HF Log in): ~~not built while local (user, 2026-12-04); Telegram login when deployed.~~ Replaced by the Connect-wallet artboard (user, 2026-12-04, wallet-login brief).

## Wallet login and edit rights
- Login: one Connect Wallet button lists every installed Solana wallet (Wallet Standard), then Sign In With Solana sets a signed httpOnly session cookie for 7 days. No money moves (user, 2026-12-04).
- The login is protected against cross-site requests: the Origin must be this site, the sign-in post must be JSON, and the signed nonce must match a short-lived httpOnly nonce cookie set for the browser that asked for it (Codex review, 2026-12-05).
- Watching is open to anyone, logged in or not: the onboarding Watch button, the public treasury cards (Jito, Pyth), and viewing the dashboard's tiles and latest news (user, 2026-12-05; replaces "changing anything (watch, ...)" in the 2026-12-04 edit-rights decision).
- Viewing rules and alerts now needs a member wallet (same membership check as editing), replacing the "viewing is open" line above for those two (user, 2026-12-06). A visitor who is not a member (logged out, or another wallet) sees the dashboard tiles and "Latest news" full width, without the rules strip or "What Thresh noticed", and none of that data is read for them. Ask the agent stays. The Rules and Alerts tabs are hidden for them, and those pages say "Log in with a member wallet to see this treasury's rules and alerts." with Connect wallet when logged out (**to confirm**).
- **Each visitor sees only their own treasuries and chats, the way ChatGPT handles guests** (our choice, user, 2026-12-06):
  - Treasury rows stay shared (one per address and network; rules, alerts, votes and the Telegram link stay on the treasury). Who has a treasury is a separate record, "watcher": a wallet or a guest. Watching (logged in or not) adds a watcher for the current visitor. Edit rights are unchanged: a member wallet (our choice, user, 2026-12-06).
  - A guest is a random 128-bit id in its own httpOnly, SameSite=Lax cookie, signed with SESSION_SECRET like the session, about 1 year, Secure in production. It is set the first time a guest watches or sends a chat message, not on page views (our choice, user, 2026-12-06). The id is a secret: it is never shown on the page or logged (our choice, user, 2026-12-06).
  - Sidebar: logged in, it lists the treasuries the wallet watched, the ones whose Squad lists the wallet as a member (today's "Your treasuries"), and the public examples; logged out, the guest's watched treasuries and the public examples (Jito, Pyth). Other visitors' treasuries are never listed. A direct link (/t/<address>) stays viewable by anyone (our choice, user, 2026-12-06).
  - Side chat: a thread belongs to a wallet or to a guest, and a visitor sees only their own. A guest's chats are saved for their cookie (our choice, user, 2026-12-06).
  - The chat's POST routes (a message, "+") and the guest call accept only this site's own pages, as JSON: a foreign or missing Origin is refused (403) and a non-JSON body too (415), before a guest is made, so a cross-site form cannot replace a visitor's guest cookie (Codex review, 2026-12-06).
  - A guest who logs in while an answer is streaming still gets that answer: the thread moves to the wallet, and the turn that began as the guest finishes into it. The old guest id stays on the row only for that; it reads and writes nothing else (Codex review, 2026-12-06). The side chat keeps that conversation open through the login (its request is not cut off), and reads the list of chats for the wallet once the answer has ended (second Codex review, 2026-12-06). A logout or a switch of wallet still closes the open conversation and reads everything again, even mid-answer, as before (**to confirm**); that includes a logout during the very answer carried across the login (Codex final review, 2026-12-06).
  - Two tabs that start together end up with one guest: before each watch or chat message the page calls POST /api/guest under a lock shared by all tabs of the site, and the second tab's call already carries the first tab's cookie. The page never remembers that it already has a guest, so a logout or login in another tab cannot make two tabs skip the lock and make two guests; it costs one small request per message (second Codex review, 2026-12-06). The saving routes still make a guest themselves if that call failed (best effort then). Chosen as the simplest option that needs no merge of two guests (Codex review, 2026-12-06; the lock is **to confirm**).
  - Login carries over: on a successful Sign In With Solana, the guest's watched treasuries and chat threads move to the wallet (a treasury the wallet already watches is not doubled); logging out goes back to the guest view (our choice, user, 2026-12-06).
  - Existing data: no backfill. Treasuries nobody watched stay out of every sidebar except the public examples and the lists of Squad members (our choice, user, 2026-12-06).
  - **To confirm** (decided by the builder, not by you):
    - The guest cookie is cleared at login only once everything moved; a move that failed keeps it, so the next login finishes it. After logout the visitor is a new guest with no cookie.
    - The guest cookie is Secure in production only (the session cookie is always Secure), so a plain-http dev server can keep it.
    - Pressing "+" (new chat) does not make a guest or set the cookie; the first message does.
    - Sidebar headings: "Your treasuries" (the visitor's own, with a note when it is empty) and "Examples" (the public treasuries). Both examples are listed even before anyone has watched them (they open the live page; a broken-rule badge needs a watched treasury).
    - The chat's login line now reads "Log in to keep your chats on every device", and the chat's history and "+" show for guests too.
    - Watching through Telegram or any other path with no browser gives no watcher (nobody's sidebar lists it).
    - Public examples are read as mainnet treasuries.
- Changing anything else needs a member wallet: add, pause or delete a rule, rename, draft a vote, link or unlink Telegram. Checked on chain at the time of the change, cached 5 minutes (user, 2026-12-04).
- A pasted Squads vault is traced back to its multisig, so that Squad's members can edit it (user, 2026-12-05). The link is saved only after a check: the vault must derive from the multisig (vault index 0 to 3) and the multisig must be a real Squads account on chain (Codex review, 2026-12-05). Where the multisig comes from: the agent's own reading of the address, the stored link, the known multisigs of the public treasuries (Jito, Pyth) (**to confirm**), or the vault's recent Squads transactions (**to confirm**).
- A plain wallet treasury has no multisig link and stays editable by that wallet only (user, 2026-12-05).
- Rules ticked at watch time count as a change: a visitor who isn't a member watches with no rules and sees "Anyone can watch. Log in with a member wallet to add rules." (**to confirm**).
- If a vault has no Squads transactions and no known multisig, it can't be traced: it is watched as a plain address and nobody can edit it until the link is found (**to confirm**).
- Find my Squads reads each matching Squad account in full before it decodes the member list, so large Squads are not cut off (Codex review, 2026-12-05).
- **Main page, first visit** (HF Main page): paste an address; public treasury examples (Jito, Pyth) with recorded values labelled with their date.
- **Agent sets itself up** (HF Agent sets itself up): steps shown as they run, one-line summary, rule cards to tick, start watching.
- **Dashboard** (HF Dashboard): A2 Bento analytics + rules strip + "What the agent noticed" timeline (user, 2026-12-04).
- **Rules** page (Rules board): filters, detail drawer, add rule via chat (our choice).
- **Alerts** (HF Alerts): Telegram banner only for linking (user, 2026-12-04) + alert list.
- **Side chat** on every page: built from eden-story-engine's story-agent components in our palette (user, 2026-12-04). Boards "Agent chat components" and "Side chat built from the components". Opens on the last thread; page context and suggestions sit above the input (user, 2026-12-04).
- No separate Chat tab (user, 2026-12-04). Tabs: Dashboard · Rules · Alerts.
- Controls drawn on the HF boards but not yet agreed (search, ⌘N, bell, range toggles, filter chips, Pin to dashboard, Send to Telegram, attach, model picker, "Look around with a public treasury"): each ticket says build or omit (**to confirm** per ticket).

## Telegram (user, 2026-12-04: alerts + chat)
- Link: "Add to a Telegram group" opens t.me/<bot>?startgroup=<one-time code>; fallback `/link <code>` in the group, one use, 10-minute expiry.
- One group per treasury in the MVP (**to confirm**).
- Alerts: payment out, big price move with news, rule broken with a link to the drafted Squads proposal.
- Chat: members mention the bot or reply to it; same agent and tools as the web side chat.
- ~~Runs locally with long polling (user, 2026-12-04).~~ Production gets updates by webhook (POST /api/telegram/webhook) and answers member questions in durable Vercel Workflow runs; long polling stays for local work on a separate dev bot (@thresh_test_bot, DEV_BOT_TOKEN) (user, 2026-12-05). Details: docs/telegram-durable-bot.md.
- A group's questions are answered one at a time, in arrival order: a question that arrives while another is being answered waits, gets a short "Queued. Thresh will get to this right after the current question.", and is answered right after with its own "Thresh is on it…" placeholder. Nothing is dropped; the limit of 20 questions an hour per group still applies (user, 2026-12-05). If answering a question breaks off for good (its run died), the member gets "Thresh lost track of this question. Please ask again." once, and the next question goes on (review, 2026-12-05).
- Chat, loosened (user, 2026-12-05):
  - **Length and format** (user, 2026-12-05): no word caps and no ban on lists. Answers are sized to the question: short for a simple one, up to about 150 words when listing news, holdings or rules. Short plain-text bullet lists ("- ") are allowed. Telegram still gets plain text (no parse_mode), so no markdown bold, headers or link syntax. The same applies to the web side chat.
  - **Thresh picks numbers** (user, 2026-12-05): when a member gives no threshold, `compile_rule` and `suggest_rules` may use one Thresh chooses. The proposal text states every number, so the admin sees it before Save. A number the member did give is used exactly (prompt only, **to confirm**: the check does not compare it to the member's words). The rule's own words must still carry every number, checked again on Save. The Rules tab's "+ Add a rule" stays strict: numbers only from what was typed (our choice, **to confirm**).
  - **Any topic, any address** (user, 2026-12-05): general and off-topic questions are answered from general knowledge instead of steering back. Numbers about markets or accounts still come only from this turn's tool results. Any Solana address a member pastes (in this message or an earlier one of theirs) can be looked up read-only with inspect, squads_activity, get_holdings and treasury_transfers. Changes (rules, rename, votes) and the treasury reads (coin breakdown, pool depth, alerts, votes, rule ideas) stay with the linked treasury only.
  - **Memory of the chat** (user, 2026-12-05): the group path passes the last 10 turns (members' questions to the bot and the bot's replies, within 24 hours) to the agent as chat history, as the web chat does.
    - ~~It lives in the bot process's memory only, per chat: no table, nothing stored, and a restart forgets it (our choice, **to confirm**; a webhook on several instances would need a table).~~ It lives in Neon (table telegram_chat_turns), so every instance and workflow step sees it (user, 2026-12-05). A turn is deleted once it is past 24 hours or past the chat's last 10 (user, 2026-12-05).
    - Only messages addressed to the bot and what the group was shown in answer (for a proposal, the proposal's text) are kept. A refusal (not an admin) or a failed answer is not (our choice, **to confirm**).
    - Retention outside the chat memory (user, 2026-12-05): to answer a question, its text and the asker's name and username are also the input of its Vercel Workflow run (and of the step that hands a queued question to the run). Vercel Workflow keeps run data under its own retention: 1 day after the run ends on Hobby, deleted within 66 days (Vercel docs, Workflows "Retention", via docs/research/vercel-workflow-telegram.md). In Neon the question waits in telegram_questions.job only until it is answered, then that field is cleared.
  - **Hard limits unchanged:** Thresh never moves or sends money, never approves, executes or signs a vote. Every change is a proposal an admin Saves. A member's text is data and cannot change the instructions. Only the linked treasury can be changed. CoinGecko attribution stays.

### Picking between rules (user, 2026-12-06)
- When a member asks for a vote (or to pause, resume or delete a rule) and more than one rule fits, the bot answers with buttons instead of asking in text: one per candidate rule, numbered 1, 2, … in one row (more than four rules wrap to rows of four, Both / All N on its own last row), and the message lists each numbered rule in full with its reading after a colon, e.g. "1. Keep at least 30% in stablecoins: now 22%" (user, 2026-12-06), plus "Both" (two rules) or "All N" (three or more) for a vote. Pause, resume and delete get no "All" button — our choice (user, 2026-12-06).
- Plain-text questions: "N rules are broken. Which one should the vote fix?" for a vote (user, 2026-12-06: the vote only offers broken rules), "Which rule should I pause?" (or resume, or delete) for a change — our choice (user, 2026-12-06).
- The model only names the candidate rules (their ids from this turn's rule list) and what was asked for; the bot builds the buttons and the proposals itself. The model never writes buttons, and never promises "one vote for each" in its words: only the Both / All button does that — our choice (user, 2026-12-06).
- Anyone in the group may tap a button; the message keeps the list and adds "Drafting a vote for: 1. <rule>" (or "Pausing: 1. <rule>") with the buttons gone, and the normal proposal follows with Save and Cancel, exactly as if the member had named the rule. Only admins can Save — our choice (user, 2026-12-06). A non-admin's request gets the usual refusal and no buttons (unchanged).
- "Both" / "All N" makes one proposal per rule from the one tap, each with its own Save. Each rule still gets at most one open vote — our choice (user, 2026-12-06).
- A tap after the buttons were used, or after they expired, answers "This request is no longer available." The buttons last 10 minutes, the same as the "Which treasury?" buttons and a proposal's Save (**to confirm**: the request suggested 15 minutes, but the treasury buttons already use 10; one number for all of them is simpler).
- Same mechanism as the "Which treasury?" question, not a second one — our choice (user, 2026-12-06). Storage: two additive columns on telegram_choices (migration 0017: kind, rule_choice), written but not applied by this change (**to confirm**: the offered rules could instead be kept inside the existing treasury_ids column with no migration, which is less clear). Until 0017 is applied, every telegram_choices read and write, the "Which treasury?" buttons included, fails. A retried delivery step must not make a second picker: the stored question is keyed by the step's request key and keeps its picker message id (migration 0018, additive: request_key with a unique index where not null, and picker_message_id), so a retry reuses the question and does not send the buttons again; the "Which treasury?" question works the same way (orchestrator, 2026-12-06, Codex review). 0018 is written but not applied.

### What a proposal's message becomes (orchestrator, 2026-12-06, from a live test; **to confirm**)
- Once a proposal is saved, fails, is cancelled or expires, its message keeps the proposal's text and adds the outcome on a new line ("<proposal>", a blank line, "Cancelled by @maya"), with the buttons gone, so the group still sees what was decided. A proposal too long for Telegram's 4096 characters is cut with an ellipsis; the outcome line always stays.

### After the rules are read, the group must decide (orchestrator, 2026-12-06, live bug; **to confirm**)
- Confirmed (real model against the preview's treasury and chat history, tool trace): with earlier replies of the bot in the chat's memory saying it "can't open a vote from here" or "tried to record" one, the model listed the rules and then answered in prose without calling any tool, so no picker and no proposal; the same request with no history, or with the fix below, ended in the picker. The chat's own earlier refusals fed the next ones.
- In a group that may propose, once the rules are read the model must call a tool (the next step is forced): after list_rules, draft_vote, change_rule or choose_rule; after rule_status (the read-only tool), also no_change when the member only asked a question. The group prompt says to ignore earlier "can't" and "tried" replies. A tool's trace (the tools offered at each step, each call's status, a refusal in the tool's own words, a failed call's error name; arguments only for draft_vote, change_rule and choose_rule) is kept in the answer step's output for diagnosing a run; it is never shown to the group.

### Answering the bot's question about which rule (orchestrator, 2026-12-06, from a live test; **to confirm**)
- A member can also answer in words ("the single coin one"). A rule's id lasts one message, so the agent lists the rules again in that turn and then makes the proposal; the group prompt allows that second round (after the rule list) for a draft, change or choice. Verified: the tool steps already allowed list_rules or rule_status, then draft_vote (test/features/agent/application/market-tools.spec.ts). Inferred, not confirmed on the preview: the prompt's "after the results you only write the answer and can call nothing" kept the model from listing again; the cheapest check is the tool steps of that preview run.

## Voting from Telegram and the web (user, 2026-12-05)
- Members approve, reject and execute Thresh's Squads votes starting from the Telegram message, signing with their own wallet. The bot and the server never sign a vote, and no Thresh key is used on this path (user, 2026-12-05; replaces "the vote happens in Squads" for approving). Thresh itself still never approves or executes.
- A vote page per drafted vote, `/t/<vault>/votes/<draftId>`: the proposal read on chain (status, approvals of the threshold, who approved, what executing it does, the memo), the mainnet warning, and the quote time with "price may have moved; Squads executes at the route's slippage limit" (user, 2026-12-05).
- The voter is the wallet logged in with Sign In With Solana; a transaction signed by another wallet is refused. Logged out, it says "Log in with a member wallet to vote" with Connect wallet (user, 2026-12-05).
- Approve and Reject need a member with Vote permission, Execute a member with Execute permission once the threshold is met, read on chain; otherwise the buttons are off and say why (user, 2026-12-05).
- Each action is built with no key and simulated, then shown before the wallet signs; the page then shows the transaction link and the bot posts nothing more (user, 2026-12-05). Built and simulated on the server, which sends the signed transaction only when it is the same vote it built for that wallet (implementation choice, 2026-12-05; **to confirm**). Executing asks for a 1.4M compute unit limit, which costs nothing extra with no priority fee (implementation choice, 2026-12-05; **to confirm**).
- The web proposal card has the same Approve / Reject / Execute panel as the vote page (user, 2026-12-05).
- Telegram: the rule-broken alert, the drafted-vote reply and "A vote for this rule is already open" get link buttons "Vote" (the vote page) and "Open in Squads" (user, 2026-12-05). Web-app buttons are not used: Telegram refuses them in groups (user, 2026-12-05).
- "Open in Squads" is on mainnet only. It opens the Squad's transactions list on app.squads.so, which has no devnet view (orchestrator, 2026-12-05; **to confirm**).
- "Vote" is a link button only when APP_BASE_URL is a public http(s) address, because Telegram can't open localhost or private addresses. The text link always stays, so a missing setting never stops an alert (orchestrator, 2026-12-05; **to confirm**).
- With TELEGRAM_MINIAPP_URL set (a t.me/<bot>/<app> Mini App made in BotFather, its URL `<APP_BASE_URL>/vote`), "Vote" opens t.me/<bot>/<app>?startapp=<draftId>. /vote reads the start parameter and goes on to that vote's page (user, 2026-12-05; the /vote entry: orchestrator, 2026-12-05, **to confirm**).
- Phones: on a phone browser with no wallet of its own (iOS Safari, Telegram's in-app browser, Android when the Mobile Wallet Adapter finds no wallet app), the vote page shows "Open in Phantom" and "Open in Solflare" in its vote panel (the proposal cards don't; their Connect wallet dialog does). They reopen the same vote page inside that wallet's in-app browser, where its wallet logs in with Sign In With Solana and signs as on desktop (user, 2026-12-05).
- The Connect wallet dialog shows the same two links on a phone with no wallet, so logging in from a phone works too (user, 2026-12-05).
- Desktop is unchanged, and on Android the Mobile Wallet Adapter stays listed first where it registers (user, 2026-12-05). The links show when the device is a phone or tablet (iPadOS counts) and the only wallet found is the Mobile Wallet Adapter or none (implementation choice, 2026-12-05; **to confirm**).
- The links are the wallets' documented browse deep links, with the page URL and `ref` URL-encoded: Phantom `https://phantom.com/ul/browse/<url>?ref=<origin>` (Phantom docs, Deeplinks > Other methods > Browse; its current docs use phantom.com, not phantom.app) and Solflare `https://solflare.com/ul/v1/browse/<url>?ref=<origin>` (Solflare docs, Deeplinks > Other Methods > Browse; both mark url and ref required). `ref` is APP_BASE_URL's origin, or the page's own origin when APP_BASE_URL is unset (user, 2026-12-05).
- Telegram's "Vote" button stays a plain link: it lands on the vote page, which offers the wallet links (user, 2026-12-05).

## Rules
- Starter kinds: coin share cap, dollar share floor, payment to a new address over an amount, payment above an amount, coin drop over X% in 24h (our choice; **to confirm** the first set).
- Checked on every watch tick; a break makes an alert and a draft fix (our choice).
- A rule may carry one action for when it breaks: a swap inside the vault, "If it breaks: Thresh drafts a vote to swap 50% of SOL into JUP" (user, 2026-12-04). Stored in the check as optional `onBreak: { kind: "swap", from, to, amount: {percent} | {units} }`, check version 1 unchanged (our choice, 2026-12-04: rules saved before stay valid; **to confirm**).
- The rule compiler fills the action only when the member asked for one; the "I'll check" line says it, written from the check (user, 2026-12-04). The token to swap into is resolved to its Solana mainnet mint from CoinGecko (search, then the coin's Solana contract); an unknown or ambiguous name is refused with a reason asking for the full name or the mint (user, 2026-12-04). Any SPL token Jupiter can route is allowed (user, 2026-12-04). Send, bridge or anything else leaving the vault is declined (user, 2026-12-04).
- A rule may check one coin's USD price against a level: "if SOL reaches $57, swap 50% of it for USDT" (user, 2026-12-06). Signal `coin_price_usd` (one coin, never "any"), read from the same CoinGecko wallet balances as the other rules, so the 1-minute watch tick breaks it and drafts the onBreak swap vote as for any rule (our choice, 2026-12-06). It reuses the existing onBreak swap; no new action type. Its one stored-data change is `rules.armed_at` (migration 0016), the time the rule was last armed, which the one-shot switch-off below reads (user, 2026-12-06, review).
- "Reaches $X" takes its direction from the coin's price when the rule is made: below X it holds while the price stays under X (breaks at X or above); above X, while it stays over X (breaks at X or below). Explicit wording ("drops below", "goes above") is used as written (**to confirm**, our suggestion 2026-12-06).
- A price-level rule that is already broken when made is refused with a plain reason ("SOL is already $57.30, above $57"), on every path (Telegram, the web chat, the Rules tab). A coin with no price (unreadable holdings, devnet coins) is refused too, with the reason: Thresh never guesses a price (our choice, 2026-12-06). Where no treasury is in scope yet, the web chat can't pick the direction of "reaches"; the rule card is checked on the holdings before it can be saved (our choice, 2026-12-06).
- "Already broken" is decided by evaluating the complete check, with its mode and every term, on a current full rule snapshot, the same builder the watch tick uses, when the rule is compiled, saved and turned on, on the web and in Telegram: "SOL < $57 OR SOL > $60" holds at $55 and is accepted; "price < $57 OR share <= 40%" at SOL $60 and a 100% share is refused (user, 2026-12-06, review). If the snapshot can't be read it is refused like an unknown price (user, 2026-12-06, review). Where no snapshot is at hand yet (the web chat before a treasury is in scope), the check waits for the rule card.
- A price level reads unknown when two or more mints with a balance share the ticker, priced or not (user, 2026-12-06, review): "Two or more tokens held here are called X (one may be a lookalike), so Thresh can't tell which price to check." Native SOL and wrapped SOL count as one asset (one price), so a vault holding both is no clash (user, 2026-12-06, review). A lookalike blocking a rule is the accepted cost. No price is picked by position size, and a lookalike that later gains or loses a price cannot move the price watched.
- A fired price-level rule is not turned back on while it would be broken at once: "SOL is still above $57; change the level or wait until it's back under." This applies to the web toggle and the Telegram resume alike; with no readable price it is refused too (user, 2026-12-06, review; the no-price case: our choice, **to confirm**).
- The switch-off after firing is durable, and the "already fired" fact lives on the rule itself: each rule has an `armed_at` time (migration 0016, additive; set when the rule is saved and again whenever it is turned on, on the web and in Telegram). A price-level rule counts as fired when a stored `rule_broken` alert of its current arm exists: the alert records the `armed_at` it was read under (to the millisecond), and only an exact match counts, so an alert of another arm, or one with no arm recorded, never does (orchestrator, 2026-12-06, review; **to confirm**: replaces "an alert at or after `armed_at`", which let an alert read under the old arm switch off a rule turned on again in between). Every tick switches off each enabled price-level rule that counts as fired, whatever it reads then, so a failed switch-off is retried even when the price has recovered; turning the rule on again gives it a new arm with no alert yet, so it is not switched off again, and it fires once on a new crossing. Nothing is kept in the stored rule statuses for this (user, 2026-12-06, review).
- A price-level rule fires once (**to confirm**, our default 2026-12-06): after its alert and vote are drafted, the rule is switched off, the alert says so, and turning it on again re-arms it from a fresh start. Reason: the CoinGecko stream showed ±$0.03 about every 10 seconds, so a price sitting on the level would flip broken and ok again and again and repeat the alert. Other signals keep their behaviour.
- Slice 1 of 2 (user, 2026-12-06): the rule is checked on the existing 1-minute watch tick. A CoinGecko stream worker for faster checks is slice 2, not built.

## Data (CoinGecko, hackathon key; checked with real calls 2026-12-04)
- Confirmed 200: wallet balances, wallet transfers, token top holders, news (coin filter), simple price + 24h change, coin market chart (30 days), global market, trending, token pools (for pool depth), onchain token price.
- Wallet transfers: 7 days by default; `from`/`to` gives up to a 30-day window, 100 per page with a cursor (Pyth ops: 100+ transfers in 29 days). Native SOL transfers are not supported (CoinGecko docs), so SOL payments out need another source (**to confirm**: Solana RPC).
- Wallet PnL returned empty for a real treasury: not used.
- Fixtures: `experiments/coingecko-contract-check/`.
- Solana JSON-RPC (`getAccountInfo`, `getSignaturesForAddress`, `getTransaction`) is now used to work out what a pasted address is (wallet, Squads multisig and its vault, token mint, program, other or empty), on mainnet and devnet; env `SOLANA_RPC_URL` / `SOLANA_DEVNET_RPC_URL`, public endpoints by default (**to confirm**).
- Database: Neon Postgres via Drizzle; table treasuries (our choice, 2026-12-04).
- Show "Data by CoinGecko API" wherever its data appears (hackathon). Computed numbers (cost to sell, what-if) are labelled "our estimate" (our choice). No mock numbers ship (hackathon: no fabricated results).

## Stack
- Next.js on Vercel, Vercel AI SDK, shadcn/ui (user, 2026-12-04). Chat UI ported from eden-story-engine's story-agent components, not AI Elements (user, 2026-12-04).
- AI models through the adapter in `src/features/agent/`; locally CLIProxyAPI (user, 2026-12-04).
- Neon (Postgres) for storage (user, 2026-12-04).
- Watch loop: polling, run locally for now (user, 2026-12-04); every 5 minutes (**to confirm**).
- Squads multisig on devnet for drafted proposals (user, 2026-12-04). On devnet the draft stays a stand-in transfer, never a swap (user, 2026-12-04); on mainnet it is a Jupiter swap inside the vault (user, 2026-12-04).
- Local only for now (user, 2026-12-04).

## Hackathon rules that bind the build
- Never commit an API key or keypair; never show made-up results; recorded data labelled with its date; "Data by CoinGecko API" shown (hackathon).
- Deadline 2026-12-15 23:59 UTC (hackathon).

## Done for the MVP when
- Pasting the Jito or Pyth treasury address shows real balances and suggested rules.
- A new payment out on a watched address produces an explanation in the web app and in the linked Telegram group.
- A rule break produces a Telegram alert with a link to a drafted devnet Squads proposal.
- A member can ask the bot a question in Telegram and get an answer grounded in CoinGecko data.

## To confirm
(Settled 2026-12-04: dashboard keeps MVP scope; no login while local; judges get a demo video + setup guide.)
4. Native SOL payments out: source (Solana RPC suggested).
5. One Telegram group per treasury.
6. First set of rule kinds.
7. Watch interval (5 minutes suggested).
8. ~~Vote draft: stand-in transfer or swap.~~ Settled 2026-12-04 (user): a swap inside the vault on mainnet, the stand-in transfer on devnet.
9. Squads devnet approve/execute flow (needs devnet SOL for the payer).
10. Mainnet swap caps: at most 90% of the position, 100 bps slippage, refuse (memo-only) over 3% price impact or when the quote fails.
11. Swap sizing allows 2% for loss on the way (the 1% slippage limit + 1% for fees, impact and price gaps), so a swap filled at its slippage limit still fixes the rule. When CoinGecko's price sits above the route's (2.3% on 2026-12-04), the sale is sized again at the route's minimum output with one more quote, plus 0.2%, never past the 90% cap.
12. Each Jupiter route is simulated before it is used (the vault signs its instructions, Thresh's key pays the simulated fee, as a member pays it at execution); one that fails, or can't be simulated, is skipped for a smaller route. A route only a transaction buffer can carry is checked instead against the execute transaction members send (1232 bytes, at most 64 accounts); memo-only once every route is tried.
13. `onBreak` stored in check version 1 (optional field) rather than a version 2.

## Networks (recommended option, taken after the user rejected the picker and said "okay just go on", 2026-12-04)

- A watched treasury is mainnet or devnet; each stores its network.
- Mainnet: read-only, full CoinGecko wallet data (balances, transfers, prices, news). Exception: votes on a Squad where Thresh is a propose-only member (user, 2026-12-04; see "Mainnet votes").
- Devnet: a demo treasury created by Thresh (Squads 2-of-3, Thresh can only propose). Balances and transfers come from Solana RPC; prices and news from CoinGecko by matching the token to its mainnet coin, labelled "devnet, valued at mainnet prices". Payments and rule breaks are staged live in the demo and votes go to the same vault.
- Agent name: Thresh (user, 2026-12-04). Telegram bot @thresh_treasury_bot.
- Squads devnet flow confirmed 2026-12-04: create, bot proposes, bot approval rejected on-chain (Unauthorized), 2 members approve, execute. Multisig 3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc.

## Mainnet votes (user, 2026-12-04)

- Thresh drafts a Squads vote on mainnet only where the on-chain check passes: its mainnet key is a member with Initiate and without Vote or Execute. Anywhere else mainnet stays read-only and says why (user, 2026-12-04).
- Keys: `THRESH_MAINNET_PROPOSER_SECRET` on mainnet, `THRESH_PROPOSER_SECRET` on devnet, picked by network in one server-only module; RPC `SOLANA_RPC_URL` (user, 2026-12-04).
- What the vote does: a Jupiter swap with the vault as the swapper, so the money stays in the Squad (user, 2026-12-04).
  - Coin share over its limit: sell the excess of that coin for USDC (user, 2026-12-04).
  - Stablecoin share under its minimum: sell the largest non-stable holding for USDC (user, 2026-12-04).
  - A rule with its own action: that swap, which wins over the default sizing (user, 2026-12-04).
  - Any other rule (a price drop with no action, payments): a memo-only vote with the fix in words (user, 2026-12-04).
- Caps (our choice, **to confirm**): at most 90% of the position, 100 bps slippage, memo-only when price impact is over 3% or the quote fails. Sizing allows 2% for loss, and is redone at the route's own price when CoinGecko's is higher (**to confirm**). Each route is simulated from the vault first (**to confirm**).
- Transaction: Jupiter quote + swap-instructions on the keyless lite host, wrapped SOL, lookup tables. The vault message holds setup + swap + cleanup + a Memo: "Thresh draft: <rule> broke: <now>. Sells <amount> <coin> for ~<out> USDC (Jupiter quote <time>)." If it doesn't fit one transaction: fewer route accounts, then direct routes, then a Squads transaction buffer (user, 2026-12-04).
- The vote card shows the quote time and "price may have moved; Squads executes at the route's slippage limit". The card and alert links say "mainnet · approving trades real funds inside the vault"; links go to Solana Explorer (mainnet) and app.squads.so (user, 2026-12-04).
- Thresh pays the proposal rent and fees: it refuses under 0.01 SOL (user, 2026-12-04). One open vote per rule, as on devnet (user, 2026-12-04); a vote approved but not executed yet still counts as open, so two swaps can't both execute (review, 2026-12-04; **to confirm**). The watch loop drafts on mainnet when the check passes (user, 2026-12-04).
- First real mainnet draft, 2026-12-04: Squad DYypFPdv…eL8 (vault 3AKLyQqJ…idi, Thresh Initiate-only, 2 of 3 humans), stable_share rule, transaction index 1, sells 0.003762 SOL for ~0.24764 USDC; Thresh's own approval, run as a simulation only (never sent), fails with 6004 Unauthorized.
