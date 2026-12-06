# Status: treasury-steward (placeholder name)

Slug: treasury-steward · Parent issue: none yet · Size: light · Stage: 2

| Doc | Version | Approved |
|---|---|---|
| brief.md | 2 (2026-12-04) | yes, 2026-12-04 ("looks good let's build") |
| design (skeleton only, inside brief.md) | | |
| tickets | | |

## Inputs carried forward
- Hackathon: Long Tail (CoinGecko API x Superteam), AI Agents track. Submissions close 2026-12-15 23:59 UTC. Listing: https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data
- Size light (user, 2026-12-04). Name is a placeholder (user, 2026-12-04).
- Network: Mixed (user, 2026-12-04): watch a real public treasury read-only on mainnet; show suggest-and-approve on devnet with a labelled stand-in transfer. No real swap.
- The bot only suggests; members approve (user accepted the idea as pitched, 2026-12-03).
- treg is an optional layer: the build must run for judges with only a CoinGecko key.
- Research: `research/competitors.md`, `research/squads-spike.md` (on-chain run still blocked on devnet funding), `research/coingecko-contract-check.md`.

## To confirm
- Price-level rules (slice 1, 2026-12-06): the one-shot re-arm (the rule switches itself off after it fires; turning it on again re-arms it) and the direction rule for "reaches $X" (current price below X: holds while under X; above X: holds while over X) are our defaults, not approved (brief.md, Rules). Slice 2, a CoinGecko stream worker, is not built.
- Squads spike: the bot's rejected approval and the approve/execute flow are not yet proven by a run (needs devnet SOL for the payer).
- Whether the official Squads app shows a devnet multisig (inferred: no).

## Parked tickets

## Changelog
2026-12-04 · STATUS · created at stage 0 · frame confirmed by the user
2026-12-06 · brief · price-level rules ("if SOL reaches $57, swap 50% of it for USDT") added on the existing 1-minute tick (user, 2026-12-06); one-shot re-arm and direction rule marked to confirm

## Decisions from sketch review (2026-12-04)
- Sidebar lists chats; one chat per treasury, each with its own rules, dashboard and alerts (our choice).
- Look: black and white pixel (ordered) dither with about 10% orange pixels, animated (our choice).
- Flow: log in, chat with the agent, dashboard (our choice).
- Agent capabilities 1-5 (user, 2026-12-04): agent sets itself up from the address and suggests rules; learns monthly spending from payments out; explains payments out; explains price moves with news; watches big holders of coins the treasury holds. Rule-break fix drafting stays.
- Look: orange only, no second accent; arcade-style rule health bars (user, 2026-12-04).

## CoinGecko key checks (2026-12-04, hackathon key, plan "Other", 500/min, 500k/month)
- Confirmed 200: wallet balances, wallet transfers, token top holders, news (coin_id filter works), key info. Fixtures in experiments/coingecko-contract-check/.
- Wallet PnL returned empty for a real treasury: not usable.
- Transfers history looks short (Pyth ops: 21 transfers spanning ~15 hours, no next page). Learning monthly spending may need us to store transfers over time or read Solana history: to confirm.

## Stack (user, 2026-12-04)
- Next.js on Vercel, Vercel AI SDK for the agent, shadcn/ui for components, AI Elements (shadcn's AI chat components for the AI SDK, docs at ui.shadcn.com/docs/ai-elements) for the chat and side chat.
- AI Elements needs Tailwind in CSS-variables mode: the dither look and orange-only palette go in as shadcn theme variables plus our own dither classes (to confirm when building).
- Inference via CLIProxyAPI (user, 2026-12-04): app code asks for a role (agent / fast); AI_MODEL_AGENT / AI_MODEL_FAST pick "provider:model"; providers proxy (CLIProxyAPI, AI_PROXY_BASE_URL + AI_PROXY_API_KEY), openai, anthropic, openrouter (OPENROUTER_API_KEY), registered only when their env is set. Code: src/features/agent/. Local: brew service on 127.0.0.1:8317, signed in with a ChatGPT (Codex) account.
  - Confirmed 2026-12-05: openrouter:deepseek/deepseek-v4.1-flash-1017 via pnpm ai:smoke returned get_price {"coin":"bitcoin"}. The AI SDK warns the OpenRouter provider (3.1.0) runs in v2-spec compatibility mode under ai 7; tool calls work.
  - Confirmed 2026-12-04: /v1/models lists the gpt-6.x models; a chat completion with one tool returned a correct tool call (gpt-6-luna, about 2 s).
  - To confirm: CLIProxyAPI only listens on localhost, so a Vercel deploy can't reach it. The public demo needs either a normal API key behind the same env vars or a hosted proxy.
  - To confirm: whether serving a public app from a personal ChatGPT subscription is allowed by OpenAI's terms (assumed not; fine for local dev and recording the demo).

## MVP scope (user, 2026-12-04)
- ~~No connect wallet: paste a treasury address to watch.~~ Replaced: Connect Wallet + Sign In With Solana (user, 2026-12-04, wallet-login brief). Watching stays open to anyone (user, 2026-12-05).
- Telegram bot: alerts + chat in a linked group; votes stay in Squads.
- MVP: watch a treasury, explain payments out, price moves + news, rule breaks + draft fix. Not in MVP: learning monthly spending, watching big holders.
- ~~Local only for now.~~ Deploying on Vercel (Hobby) for the live link: the Telegram bot runs on a webhook + Vercel Workflow, its state in Neon (user, 2026-12-05). Details: docs/telegram-durable-bot.md.

## Design picks (user, 2026-12-04)
- High fidelity boards are the design source: HF Log in, HF Main page, HF Agent sets itself up, HF Dashboard (A2 Bento + rules + timeline), HF Alerts + Telegram banner (banner only).
- Agent chat (side chat) uses eden-story-engine's story-agent components (features/story-agent/presentation: ChatBubbles, ActivityRow, WorkingCard, WorkedFold, ActivityTimeline, QuestionCard, ReviewCard, ReplyCard, RunErrorCard, Composer, MentionSuggestions, AgentChatPanel), recoloured to the black/white/orange palette. Board: "Agent chat components" + "Side chat built from the components".
- Step kinds: tool, output, action (from eden) plus skill (ours: / actions like /explain, /vote).
- Side chat opens on the last thread; page context + suggestions sit above the input.

## CoinGecko checks, round 2 (2026-12-04)
- Confirmed 200: /global, /search/trending, /coins/solana/market_chart (30d), token pools (BONK), onchain token price, simple price with 24h change. Fixtures saved.
- Wallet transfers: from/to window up to 30 days, cursor pages of 100 (Pyth ops 29 days: 100+ with a next page). Earlier "short history" was the 7-day default. Native SOL not supported (docs).

## Build decisions (user, 2026-12-04)
- Dashboard keeps MVP scope: no runway tile, no big-holders tile, no holder alerts for now.
- ~~No login while local; HF login screen waits for deploy.~~ Replaced by wallet login (user, 2026-12-04, wallet-login brief).
- Edit rights (user, 2026-12-05): watching and viewing are open to anyone; rule changes, rename, votes and Telegram link/unlink need a member wallet. A pasted vault is traced to its Squad. Details in brief.md, "Wallet login and edit rights".
- Git: branch + commit per ticket, push to Jhayrolandero/treasury-steward, issues + PRs on the board.
- Judges: demo video + setup guide; no CoinGecko-only mode. (Superseded below: the listing also asks for a live link and a public repo.)

## Submission rules (listing, read 2026-12-04: https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data)
- Must submit: a live link to the app (a repo link only if there is no UI), a public GitHub repo, a demo video of up to 3 minutes (YouTube, Loom or X), a README with setup steps, .env.example, "How Coingecko API is used", "How Solana is used", and 2–4 screenshots/GIFs.
- Judged on: usefulness; Coingecko data at work; execution ("works end to end, and a judge can run it from the README"); Solana integration; design and demo. AI Agents lens: "does it act reliably on its own, and are its answers grounded in data?" No weights given.
- Not considered: mock-ups or concept videos without a working build. Leaked keys or fabricated results disqualify.
- Results 2026-12-22. Access form deadline 2026-12-12 23:59 UTC.
- Conflicts with current plan (to confirm): "local only" vs the required live link; CLIProxyAPI can't serve a deployed app; the repo is private and must be public at submission.

## Ship plan (user, 2026-12-04)
- Build locally now; deploy on Vercel before Dec 15 for the required live link. Deployed app uses a normal AI API key through the adapter; Telegram webhook ~~and a Vercel cron for the watch loop~~ at deploy time. The plan is Hobby, where Vercel Cron runs at most once a day (Vercel docs, Cron Jobs "Usage and pricing"), so cron-job.org calls /api/cron/watch every minute instead (user, 2026-12-05). Setup: docs/deploy-cron.md.
- Demo story (3 min): paste a real treasury → agent reads it and suggests rules; dashboard with real numbers; a real payment out from an active public treasury (Pyth ops) explained in the app and Telegram; a rule break → devnet Squads vote drafted; a member asks the bot in Telegram and gets an answer with CoinGecko news.
- Note: CoinGecko onchain data is mainnet only, so payment explanations use a real mainnet treasury; the Squads vote runs on devnet.
