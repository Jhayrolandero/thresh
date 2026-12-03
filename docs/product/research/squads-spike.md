# Squads v4 devnet spike: RESULT

Status of the on-chain run: **NOT RUN. Blocked at the funding step.** `node spike.mjs` exits 2 before step 1 because the devnet airdrop is unavailable (see below). Nothing below about signatures is invented; the signature section is empty on purpose.

## On-chain run

| Item | Value |
| --- | --- |
| Cluster | devnet, https://api.devnet.solana.com |
| Payer to fund by hand | `DC3mJTk1KQjRshtGU2J5h3rYiENztjr5XhmFvuQrB3hx` (needs >= 0.05 devnet SOL) |
| Multisig address | none yet (created in step 1) |
| Signatures, steps 1-6, rejected bot approval | none yet |

Why it stopped (Confirmed, from running `node spike.mjs` this session): `requestAirdrop` on https://api.devnet.solana.com returned, twice (one retry after 30 s), `410 Gone: The RPC faucet is closed on this cluster. Request test SOL at https://faucet.solana.com`. This is a closed faucet, not a rate limit. The brief forbids third-party faucets that need sign-in, so the script prints the payer pubkey and exits 2.

To finish: send >= 0.05 devnet SOL to the payer above, then `cd experiments/squads-devnet-spike && node spike.mjs`. Re-runs reuse `.keys/`, create a fresh multisig each time (fresh `createKey`), and only airdrop when the payer is short.

What the run already confirmed on devnet: the script read the Squads v4 `ProgramConfig` account from devnet (PDA from `getProgramConfigPda`) and got `multisigCreationFee = 0` and a treasury address, so the v4 program is live on devnet (Confirmed by run; also README below).

### Permission proof (Expected, not yet run on chain)

Source says the bot's approval must fail with `Unauthorized` (custom error 0x1774): `proposal_vote.rs:59` requires `Permission::Vote` after the `NotAMember` membership check just above it; the bot has only `Permission::Initiate`. `vault_transaction_create` and `proposal_create` need `Initiate` only (`https://github.com/Squads-Protocol/v4/blob/3a39735d0c56249bf2ce4b16b3229d7be87ad55f/programs/squads_multisig_program/src/instructions/vault_transaction_create.rs`, `https://github.com/Squads-Protocol/v4/blob/3a39735d0c56249bf2ce4b16b3229d7be87ad55f/programs/squads_multisig_program/src/instructions/proposal_create.rs`). The script sends the bot's approve with `skipPreflight: true` so the failed tx lands with a signature and logs, and exits 1 unless the error is exactly custom code 0x1774. This is a source reading, so it is **Unverified on chain** until the run completes.

Line references below are against Squads-Protocol/v4 commit `3a39735d0c56249bf2ce4b16b3229d7be87ad55f` (main when read, 2026-12-04), file paths under `programs/squads_multisig_program/src/`, and against the installed `@sqds/multisig` 2.1.4 in `node_modules`.

## Answers

### a. Does the official Squads web app show and let members approve a DEVNET multisig?

**Unverified.** URL: https://app.squads.so (returned HTTP 429 to curl and is a client-rendered app, so I could not inspect it; I did not try it in a browser).

- Confirmed: the v4 program is deployed to Solana Devnet at the same address as mainnet, `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf` (https://raw.githubusercontent.com/Squads-Protocol/v4/main/README.md, "Program (Smart contract) Addresses").
- Confirmed (docs say mainnet only for the product): "Squads Protocol is running on Solana mainnet" (https://docs.squads.so/main/additional-resources/faqs.md, troubleshooting item 2). No docs page I read mentions a devnet option in the web app (searched llms.txt, quickstart, FAQ, transactions, swaps, time-locks, cancel-proposal).
- Confirmed: https://devnet.squads.so answers 301 to https://squads.xyz/ (curl -I), so there is no separate devnet host at that name.
- Inferred: the web app is mainnet-only, or at least devnet is undocumented. Cheapest check: open app.squads.so in a browser, switch the wallet to devnet, and search for the multisig address printed by the finished run. Plan to approve with members through the script, not the UI.

### b. Can a Squads v4 vault transaction carry a Jupiter swap (lookup tables, account limits, size)? What does the SDK expose?

**Confirmed that the program and SDK support lookup tables and large messages; Unverified that a real Jupiter route fits end to end (nothing was built or executed).**

- The wrapped message has an `address_table_lookups` list (`instructions/vault_transaction_create.rs:149`); the account index fields are `u8` and instruction data length is `u16` (`instructions/vault_transaction_create.rs:144-171`, SmallVec types).
- Execution needs the lookup table accounts passed as remaining accounts first, then the static accounts, then the looked-up accounts (`instructions/vault_transaction_execute.rs:42-45`).
- SDK `vaultTransactionCreate` takes `addressLookupTableAccounts?: AddressLookupTableAccount[]` and `ephemeralSigners: number` (`node_modules/@sqds/multisig/src/rpc/vaultTransactionCreate.ts:35,40`). `transactionMessageToMultisigTransactionMessageBytes` compiles with a custom v0 compiler that allows program ids to come from a lookup table (`src/utils.ts:91,110`). `accountsForTransactionExecute` fetches the lookup tables from chain and builds the remaining-account list (`src/utils.ts:147`).
- Size: the create transaction carries the whole message in instruction data, so a normal Solana transaction limit of 1232 bytes applies (Jupiter states the 1232-byte limit: https://developers.jup.ag/docs/swap/advanced/reduce-transaction-size.md). For bigger messages the program has a transaction buffer: create, extend, then `vault_transaction_create_from_buffer`, with `MAX_BUFFER_SIZE = 10128` (`state/transaction_buffer.rs:8`). Note: a comment in `instructions/transaction_buffer_create.rs:72` says 4000 bytes, but the constant it checks is 10128, so I trust the constant.
- SDK 2.1.4 exposes the buffer only as low-level generated instruction builders (`lib/generated/instructions/transactionBufferCreate|Extend|Close.d.ts`, `vaultTransactionCreateFromBuffer.d.ts`); there is no `rpc.*` helper for it (checked: nothing buffer-related in `src/rpc` or `src/instructions`).
- Jupiter side: the current Swap API V2 `/build` returns raw instructions plus `addressesByLookupTableAddress` (https://developers.jup.ag/docs/swap/build/index.md), supports `maxBytes` (1-1232) to budget bytes, and notes your own extra instructions and signers are not counted by it (reduce-transaction-size.md). Jupiter also offers v1 transactions (4096 bytes, up to 64 inline accounts, no lookup tables), but that is about the outer Solana transaction; whether Squads can wrap or execute those is **Unverified** (the SDK and program read above only know v0 messages).
- Unverified: whether a real multi-hop Jupiter route plus the Squads execute accounts fits the 1232-byte execute transaction. The execute tx must carry the lookup table accounts, the static accounts and the looked-up accounts as remaining accounts (`vault_transaction_execute.rs:42-45`). Cheapest check: on mainnet, build a `/build` route, wrap it with `vaultTransactionCreate`, and simulate the execute transaction. Needs a Jupiter API key and mainnet, so it was out of scope here.

### c. Staleness: expiry, time lock, stale transaction index; what keeps a swap proposed today and signed days later safe?

**Confirmed from program source (read, not executed).**

- No expiry: a `Proposal` stores multisig, transaction_index, status, approved, rejected, cancelled lists and bump (`state/proposal.rs:13-27`). There is no deadline field; the status variants carry only a timestamp of when they were set (`state/proposal.rs`, `ProposalStatus`). So an Active proposal stays Active until it is voted, cancelled or made stale.
- Time lock (`multisig.time_lock`, seconds, max 3 months, `state/multisig.rs:9,191`): execution requires `now - approved_timestamp >= time_lock` (`instructions/vault_transaction_execute.rs:69-73`, else `TimeLockNotReleased`). It is a minimum delay between final approval and execution, not an expiry. The spike uses `timeLock: 0`. Docs: https://docs.squads.so/main/navigating-your-squad/settings/time-locks.md.
- Stale transaction index (`state/multisig.rs:200-201`): `invalidate_prior_transactions()` sets `stale_transaction_index = transaction_index`. It is called when members are added or removed, the threshold, time lock or config authority changes (`instructions/multisig_config.rs:113,138,158,175,195`) and not for the rent collector (line 229 comment). Effects: a stale proposal cannot be created (`proposal_create.rs:62`), cannot be approved or rejected (`proposal_vote.rs:70-74`), can still be cancelled (`proposal_vote.rs:81`), but **an already Approved stale proposal can still be executed** (`vault_transaction_execute.rs:77-78`: "Stale vault transaction proposals CAN be executed if they were approved before becoming stale").
- So nothing in Squads protects a swap from price drift. The vault transaction stores the swap instruction exactly as built, so it executes whenever the last approval and time lock allow, however many days later. Squads' own docs say this: "This delay can result in price changes or expired routes, which can cause the swap to fail" (https://docs.squads.so/main/navigating-your-squad/trade/swaps.md); its swap UI caps slippage tolerance at 15% and shows "Minimum received" (same page).
- What keeps it safe: only the swap instruction's own minimum-out bound. Jupiter states the slippage is "baked into the transaction" at order/build time (https://developers.jup.ag/docs/swap/advanced/slippage.md; `/build` reflects it in `otherAmountThreshold`). **Inferred** (from that statement plus the vault storing the instruction unchanged): after days, the bound is relative to the old quote, so the swap either fails (safe, wasted proposal) or fills at up to the old quote minus slippage even if the market moved less or more. A tight slippage plus "re-propose if older than N minutes" is the practical control; a re-quote would mean a new proposal. Cheapest check: decode a `/build` instruction's data on mainnet and confirm it carries the minimum-out/slippage fields; not done here.
- Other protections worth stating (Confirmed in source): voters must be members with `Vote`; a config change (threshold, members, time lock) makes every older unapproved proposal stale, which is the lever for killing old swaps.

### d. Does Jupiter's swap API serve devnet routes, or mainnet only?

**Confirmed from docs: mainnet only.** "Jupiter is deployed on Solana **mainnet** only." (https://developers.jup.ag/docs/get-started/development-basics.md, tip box). I also searched the Swap API V2 overview, `/order`, `/build` pages and `llms.txt` for "devnet" or "testnet"; the only hit is an unrelated Jupiter Lend program id (llms.txt line 221, "Ho32sUQ4NzuAQgkPkHuNDG3G18rgHmYtXFA8EBmqQrAu (devnet)"). I did not call the swap API (per the brief). The base URL is `https://api.jup.ag/swap/v2` and keyless access is rate limited (https://developers.jup.ag/docs/portal/rate-limits.md, per llms.txt). Consequence: a real Jupiter swap can only be tested on mainnet; the devnet spike uses a SOL transfer as a stand-in.

## SDK notes found while writing the script

- `rpc.*` helpers only send; they do not confirm. The script polls `getSignatureStatuses` itself and fails on an on-chain error.
- `rpc.proposalCreate` (2.1.4) accepts `rentPayer` but does not pass it to `transactions.proposalCreate` (`src/rpc/proposalCreate.ts`), so the creator (the bot) would pay the proposal rent. The script builds that transaction with `transactions.proposalCreate` directly so the funded payer pays and the bot holds no SOL.
- `pnpm add` reports `ERR_PNPM_IGNORED_BUILDS` for `bigint-buffer`, `bufferutil`, `utf-8-validate`; the SDK loads fine and falls back to pure JS ("Failed to load bindings, pure JS will be used").
