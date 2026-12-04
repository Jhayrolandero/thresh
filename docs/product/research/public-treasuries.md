# Public Squads treasuries on Solana mainnet: read-only demo candidates

Read 2026-12-03 (slot about 477,053,000) from https://api.mainnet-beta.solana.com. Only read calls were sent (getAccountInfo, getBalance, getTokenAccountsByOwner, getSignaturesForAddress, getTransaction). Balances change; re-read before any demo. USD figures come from the Jupiter lite token API (third party, not CoinGecko) and are only used to rank shares. Show CoinGecko data separately if the app shows prices.

## Recommendation (ranked)

1. **Raydium protocol multisig, vault `GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ`.** Best fit: 143 mints with a balance, two large positions (USDC and RAY), 1,218.9 SOL. Published by Raydium, Squads **v3**. Raydium's docs say this multisig is 3/5; the chain says 2/3 (see section 1).
2. **Jito Foundation liquidity-mining vault, `8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ`.** Squads **v4**, 3-of-6. Two real tokens (JTO, JitoSOL) plus one small (W). JTO dominant. Small and easy to read.
3. **Jupiter Community Cold multisig, vault `EXJHiMkj6NRFDfhWBMKccHNwdSpCT7tdvQeRf87yHm6T`.** Squads **v3**, 4-of-7. Holds 1.70 billion JUP, about 100% of priced value. Fails the three-token preference (only JUP has a meaningful price) but is the cleanest single-token concentration case. Jupiter's other cold vault `61aq585V8cR2sZBeawJFt2NPqmN7zDi1sws4KLs5xHXV` is the same shape (1.68 billion JUP).
4. **Pyth "Pythian Council Ops Multisig", vault `GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2`.** Squads **v4**, 6-of-8. Only SOL and USDC. Useful for a threshold demo, not concentration.

**Version warning for the build.** The spike reads multisigs with `@sqds/multisig` (v4). Raydium and both Jupiter vaults are Squads v3; the v4 SDK cannot read their multisig accounts (threshold, members). A balance-only watch works for any vault (plain RPC on the vault address). If the demo shows threshold or members, use Jito (v4) or Pyth (v4), or parse v3 by hand. Whether the demo needs threshold is not in STATUS.md (it says only "watch a real public treasury read-only on mainnet").

## Verification method (same for each)

A Squads vault is a System-owned PDA, so its own owner field says nothing. Steps I ran:
1. `getAccountInfo` on the vault: owner is `11111111111111111111111111111111` (Confirmed for all three).
2. `getSignaturesForAddress` then `getTransaction` (jsonParsed) to find a past transaction that lists a Squads program (v4 `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf` or v3 `SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu`) and a multisig account owned by it.
3. `getAccountInfo` on that multisig account (owner must be the Squads program), then derive the vault PDA locally with @solana/web3.js and check it equals the published address. v4 seeds: `["multisig", multisig, "vault", [index]]`. v3 seeds: `["squad", multisig, u32 LE index, "authority"]`.
4. Threshold and member count read from the multisig account bytes. The parser is checked: it reads Raydium's published v4 multisig `tr8rgaz...` as 3-of-4, matching Raydium's docs ("Squads multisig (3/4)"), and the v3 account length 154 equals 58 + 32 x 3 members exactly.

Calls to reproduce (read-only):

```
curl -s https://api.mainnet-beta.solana.com -X POST -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["EXZY7FPccNuEvgHZMCMpww2Fen8oLWBSJzdgCsX3Djwm",{"encoding":"base64"}]}'
# result.value.owner must be SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu (v3); data bytes 8-9 = threshold (u16 LE)
# vault derivation (node + @solana/web3.js):
# v3: PublicKey.findProgramAddressSync([Buffer.from('squad'), ms.toBuffer(), u32LE(1), Buffer.from('authority')], SMPL...)
# v4: PublicKey.findProgramAddressSync([Buffer.from('multisig'), ms.toBuffer(), Buffer.from('vault'), Buffer.from([0])], SQDS4...)
```

The v3 account layout (threshold u16 at byte 8, then authority_index, transaction_index, ms_change_index, bump, create_key, allow_external_execute, keys vec) is from `Ms` in https://github.com/Squads-Protocol/squads-mpl/blob/3440b7435bd3a57b473b69477e42aa51455e48ad/programs/squads-mpl/src/state.rs (Confirmed, read 2026-12-03).

## 1. Raydium

| Item | Value | Label |
| --- | --- | --- |
| Vault | `GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ` | Confirmed |
| Published at | https://docs.raydium.io/ray/treasury (row "Protocol multisig", links to https://v3.squads.so); also https://docs.raydium.io/reference/program-addresses.md | Confirmed (fetched as .md) |
| Squads multisig account | `EXZY7FPccNuEvgHZMCMpww2Fen8oLWBSJzdgCsX3Djwm`, owner v3 program `SMPLecH...`, vault index 1 | Confirmed (RPC) |
| Evidence tx | `CSaEx2y1LvB3UrgT6EQQgG3KCL3PFUfgcH3jiJaS7fJY6SvFmZhF95WGtemFupD3PdZ47w2bxSu7vzWWJCK8FdK` (log: "Instruction: ExecuteTransaction", lists the v3 program) | Confirmed |
| Threshold / members | 2 of 3 | Confirmed (account bytes, layout from squads-mpl `Ms` above) |
| Docs vs chain | https://docs.raydium.io/security/admin-and-multisig lists a "Treasury" multisig at 3/5 with no timelock and links `v3.squads.so/dashboard/RVhaWTdG...Z09`. That link is base64 and decodes to `EXZY7FPccNuEvgHZMCMpww2Fen8oLWBSJzdgCsX3Djwm`, the same multisig as above (Confirmed). So Raydium's page says 3/5 and the chain says 2/3 today. Either the docs are stale or the membership changed. | Confirmed conflict; cause Not confirmed |
| SOL | 1,218.889813534 SOL (getBalance) | Confirmed |
| Token accounts | 161 token accounts, 144 distinct mints, 143 with a nonzero balance (several mints sit in more than one account, so sum per mint; many have no price in Jupiter data) | Confirmed |

Largest holdings by mint, summed across accounts (amounts Confirmed by RPC; share is Inferred from Jupiter prices, cheapest check: re-price with CoinGecko):

| Token (mint) | Amount | About |
| --- | --- | --- |
| USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) | 18,685,033.87 | 57% of about 32.8M USD |
| RAY (`4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R`) | 8,866,976.41 | 35% |
| wSOL (`So111...112`, 5+ accounts) plus 1,218.9 native SOL | 20,992.79 wSOL | about 4% (wSOL only) |
| USDv (`USDvUSpnhCr9yBgj3UyVrD239HRUv4RsHwH2FxsWuMk`) | 1,014,676.11 | 3% |
| USD1, USDT, JitoSOL | 16,906.95 / 14,914.60 / 10.86 | under 0.1% each |

Demo note: the long tail has no price found. A concentration rule will need a "priced tokens only" filter. The docs page also lists "treasury addresses" `CHynyGLd...` and `FS3HipLd...`; both are SPL token accounts (owner = Token program), not wallets, so do not use them as vaults (Confirmed by getAccountInfo).

## 2. Jito Foundation liquidity-mining vault

| Item | Value | Label |
| --- | --- | --- |
| Vault | `8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ` | Confirmed |
| Published at | https://www.jito.network/docs/governance/jito-foundation-actions/ : "The Foundation liquidity mining address can be monitored here: https://app.squads.so/squads/8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ/transactions" | Confirmed |
| Squads multisig account | `AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65`, v4, vault index 0 | Confirmed (RPC) |
| Evidence tx | `253nV1HzkyYMQBiRQmmRSKbxbnK7Ps4pMihSzmC6N6uUQQpPDNbX1xBNF12zd32Wpg2TLFAcFD4xtdNoTdortHED` | Confirmed |
| Threshold / members / time lock | 3 of 6, time lock 0 | Confirmed (account bytes) |
| SOL | 0.964296034 | Confirmed |
| Token accounts | 21, all nonzero; 3 have a price found (JTO, JitoSOL, W), the rest are unpriced | Confirmed |

| Token (mint) | Amount | About |
| --- | --- | --- |
| JTO (`jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL`) | 13,544,877 | about 85% of about 3.47M USD (Inferred) |
| JitoSOL (`J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn`) | 5,854.000799 | about 15% |
| W (`85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ`) | 750,000 | about 0.2% |
| JvouX2KH... | 5,854.000799 (equals the JitoSOL amount exactly) | unidentified, no price found |
| JUPDROP and others | 122,000,175 and others | no price found |

Fits the concentration demo best at a small size. The page says the multisig is used for liquidity-mining programs, so balances may drift as programs end.

## 3. Jupiter cold multisigs (Squads v3)

| Item | Community Cold | Team Cold |
| --- | --- | --- |
| Vault | `EXJHiMkj6NRFDfhWBMKccHNwdSpCT7tdvQeRf87yHm6T` | `61aq585V8cR2sZBeawJFt2NPqmN7zDi1sws4KLs5xHXV` |
| Published at | https://discuss.jup.ag/t/jup-minting-and-accountability/464 (fetched .json; Jupiter's official forum, 2024; lists both as "multisig" with Solscan links; it does not name Squads) | same post |
| Squads multisig account | `3uKRkV6eyQuNsvF2BVYdPtMC2xd8erRxc97Qz1ezqEqT`, v3, authority index 1 | `DpvfKbfPTqEt6tu41tjmYTZsr6z6vWRmDffgbTBgJm39`, v3, authority index 1 |
| Evidence tx | `5c79DEEmqcM8fB4Bw87QQNa2c57UP46RGNrCBgG9TzBkwLw9irPEhNLXnQCC4CtL5HCeEKt83srEuaoYvuTu88um` | `5vVEKtJPdTqWyXuxAkQiU5ETc3P4QqAjEBm4E3MJm8qUeQgsnTDnbK7rNUfZvDZEHhzom1SSHi3GhZVcJs4ButUc` |
| Threshold / members | 4 of 7 | 4 of 7 |
| SOL | 4.264278969 | 0.615749807 |
| JUP | 1,700,000,000.10888 | 1,682,700,001.58308 |
| Other mints | 71 more with a balance, price found for 4 (all under 100 USD) | 145 more, price found for 5 (all under 250 USD) |

All Confirmed by RPC. The vault's own recent signatures were not Squads transactions, so I found the Squads link through the signatures of the vault's JUP token account instead (the vault must sign JUP outflows). The Squads program is read from chain; the forum post (2024) does not name it. These two vaults hold about 3.38 billion JUP combined. Share: JUP is about 99.99% of priced value (Inferred, Jupiter price).

## 4. Pyth, Pythian Council Ops Multisig

| Item | Value | Label |
| --- | --- | --- |
| Vault | `GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2` | Confirmed |
| Published at | https://forum.pyth.network/t/passed-op-pip-87-pyth-token-phase-2-pyth-strategic-reserve/2293 (fetched as .json): "the Pythian Council Ops Multisig (GAdn7T...) will receive ... from the Pyth DAO Treasury (Gx4MBPb1...)" | Confirmed |
| Squads multisig account | `F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW`, v4, vault index 0 | Confirmed (RPC) |
| Evidence tx | `Wzyd58ZfK8gedrSLLqaLjVTX5jhYaB7r5MZWQoZxWQumxhsHw9AzghD1UdXD9m899UWVdDubackaTARNuLxDm6A` | Confirmed |
| Threshold / members | 6 of 8, time lock 0 | Confirmed |
| Holds | 1.026325169 SOL and 734,980 USDC (one token account) | Confirmed |

Only two assets, so it fails the "three tokens" preference. The post says the ultimate owner of this multisig is the Pyth DAO (Confirmed, quoted from the post). Its 6/8 figure in the post refers to a different council wallet, so the on-chain 6-of-8 here is my own read, not a doc claim.

## Not used (reason)

| Candidate | Why not |
| --- | --- |
| Pyth DAO Treasury `Gx4MBPb1vqZLJajZmsKLg8fGw9ErhoKsR8LeKcCKFyak` (same forum post) | System-owned, 109 token accounts. A scan of its last 40 signatures found no Squads program, but that scan did not check for RPC errors, so Squads status is **Not confirmed**. Check: rerun the scan with error checking and more signatures. |
| Raydium program-upgrade vault `FytDrVzDybM1TwFQPGb8qaxZR7dBCzNeqT3vtQsceZQK` | Confirmed Squads v4 (multisig `tr8rgazUrZzgdkfc6Q622nVJHMMzh29trdBE2uBHb4u`, 3-of-4, listed on https://docs.raydium.io/reference/program-addresses.md) but holds 18.39 SOL and no tokens. |
| Jito Foundation delegation vault `7SK8JMBUdStZdGVZGKaRmMV3zSaUUZ6YekuYAyWZY3hy` | Confirmed Squads v4 (3-of-8, multisig `CWweghh3o9Lg1kjiQxNiEZiFNFa6YungDWz35zhZEgCn`, same Jito page) but holds 1.05 SOL and no tokens today. |
| Jito DAO upgrade authority `4ivLcnNLhe4cKdpV9b4jyEmxgbYWFgktHcTyyBvYavsD` (https://jito-foundation.gitbook.io/mev/mev-payment-and-distribution/on-chain-addresses) | A recent transaction (`9jMbd8TUfgB9nqqesFtk6iRMdLYgFyVFGYJ3DzVEXMtRP2J4fdddPpH9MiNsYCNE8hCD32pDVrfehPYo1wiH7dq`) lists a Squads program, but no multisig in it derived to this address under v4 index 0-2 or v3 index 1-4. Not confirmed. Holds 0.02 SOL, 3 token accounts. Check: widen the index range. |
| JupUSD multisig `31wgH9Czzd3qgquTGxVxtxJuzBd8Fm4xEo8rPX7CNfhM` (https://developers.jup.ag/docs/jupusd/index.md) | Update authority, not a treasury; 0.08 SOL, no tokens; Squads link not checked. |
| Marinade (https://docs.marinade.finance/marinade-protocol/security/multisig-governance/) | Docs list a Serum-style multisig program and a Realms DAO, not Squads. |
| Sanctum `8JS6XsMPo2u3EyeeY3p2jvzHEhdUtCKgarHpJ3PAonyv` (17,325.86 SOL, 246 token accounts, System-owned) | Only source found is a third-party DefiLlama pull request; no Sanctum page found. Org publication **Unverified**. Check: find the address on Sanctum's own site or docs, then run the verification steps. Worth a second look because it is the largest. |
| Orca `GwH3Hiv5mACLX3ufTw1pFsrhSPon5tdw252DBs4Rx4PV` (token treasury, Treasury Report #7) | Report page (https://orca-so.medium.com/orca-treasury-report-7-24e781398dab) returned 5.5 KB to curl without the address (client-rendered), so I could not confirm Orca publishes it; Squads status not checked. |
| Bootstrap DAO `Fqi6Mydnr9hkZc5KnfgiLhVbnqeyLZf2ajKNnnWEwgBb` (their FAQ says Squads, links this address) | Not checked beyond a balance read: account does not exist as a funded wallet (0 SOL, no owner returned) and holds one token (Dj7qH...). Their FAQ links Solscan, not a Squads vault. Not confirmed. |

## Gaps and cautions

- Squads vault status is Confirmed only for the org vaults in sections 1 to 4 (and the two non-treasury vaults in "Not used"). It rests on the derived PDA matching the published address.
- Time lock and threshold can change; re-read before the demo.
- The Squads web app (app.squads.so) is client-rendered and was not opened; the Jito link to it is quoted from Jito's page only.
- No transactions were sent. No keys were used.
