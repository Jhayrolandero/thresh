# Brief: Treasury Steward (placeholder name)

Size: light · Stage 1 · Status: approved by the user on 2026-12-04 ("looks good let's build"), with the open items below still to confirm · Last edit 2026-12-04

Source tags: **user** = you decided it (date) · **hackathon** = the Long Tail listing · **our choice** = agreed in the sketch rounds · **to confirm** = my suggestion, not approved yet.

## Problem
Small groups (DAOs, studios, grant committees) keep shared money in a Squads multisig on Solana. Nobody watches it between votes: payments go out, prices move, a coin grows too big a share, and members find out late. (our choice, pitched 2026-12-03)

## What it is
An AI agent that watches one Squads treasury, explains what changed using CoinGecko data, and drafts fixes that members vote on in Squads. The agent never moves money. (user, 2026-12-03)

## MVP scope (user, 2026-12-04)
1. **Watch a treasury.** Paste a treasury address (no wallet connection). The agent reads balances from CoinGecko and suggests starter rules.
2. **Explain payments out.** Each new payment out gets a short explanation: what, how much, to whom, and whether that address was paid before.
3. **Price moves + news.** A big move in a held coin is explained with CoinGecko price data and CoinGecko news.
4. **Rule breaks + draft fix.** When a rule breaks, the agent drafts a Squads proposal on devnet for members to vote on. The vote happens in Squads.
5. **Telegram: alerts + chat.** A treasury is linked to a Telegram group. The bot posts the alerts above and answers members' questions in the group.

## Not in the MVP
- Connect wallet (user, 2026-12-04).
- Learning monthly spending (capability 2) and watching big holders (capability 5) (user, 2026-12-04). So the dashboard drops the runway tile, the big-holders tile, the BONK-holders rule and holder timeline items (user, 2026-12-04).
- Payments from chat, sub-vaults, member/threshold guard, time locks (our choice: later).
- Real swaps or any mainnet transaction (user, 2026-12-04).

## Screens (design source: high-fidelity boards on the canvas, user 2026-12-04)
Canvas: https://claude.ai/artifact/Qft1wke5FpgfCpmvuuxA23
- **Log in** (HF Log in): not built while local (user, 2026-12-04); Telegram login when deployed.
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
- Runs locally with long polling (user, 2026-12-04).

## Rules
- Starter kinds: coin share cap, dollar share floor, payment to a new address over an amount, payment above an amount, coin drop over X% in 24h (our choice; **to confirm** the first set).
- Checked on every watch tick; a break makes an alert and a draft fix (our choice).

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
- Squads multisig on devnet for drafted proposals (user, 2026-12-04). The draft is a stand-in transfer, not a swap (brief rule above); the HF board shows a SOL→USDC sale (**to confirm** which).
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
8. Vote draft: stand-in transfer or swap.
9. Squads devnet approve/execute flow (needs devnet SOL for the payer).

## Networks (recommended option, taken after the user rejected the picker and said "okay just go on", 2026-12-04)

- A watched treasury is mainnet or devnet; each stores its network.
- Mainnet: read-only, full CoinGecko wallet data (balances, transfers, prices, news).
- Devnet: a demo treasury created by Thresh (Squads 2-of-3, Thresh can only propose). Balances and transfers come from Solana RPC; prices and news from CoinGecko by matching the token to its mainnet coin, labelled "devnet, valued at mainnet prices". Payments and rule breaks are staged live in the demo and votes go to the same vault.
- Agent name: Thresh (user, 2026-12-04). Telegram bot @thresh_treasury_bot.
- Squads devnet flow confirmed 2026-12-04: create, bot proposes, bot approval rejected on-chain (Unauthorized), 2 members approve, execute. Multisig 3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc.

