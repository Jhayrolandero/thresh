# Solana RPC fixtures

Real responses, recorded 2026-12-04 from https://api.mainnet-beta.solana.com (public mainnet) and, for the
`devnet-*` files, https://api.devnet.solana.com (public devnet). Read-only calls.
Each file keeps the JSON-RPC response body verbatim under `response` (or `responses`, keyed by signature),
next to the date, method and params it was recorded with. Balances and recent transactions change: re-record
before trusting the numbers.

| File | Call | What it shows |
| --- | --- | --- |
| account-pyth-vault | getAccountInfo GAdn7TZh… | system-owned wallet (the Pyth ops Squads vault) |
| account-pyth-multisig | getAccountInfo F2iVtu54… | Squads v4 multisig, 6 of 8, vault 0 = GAdn7TZh… |
| account-jito-multisig | getAccountInfo AzYzZ7zj… | Squads v4 multisig, 3 of 6, vault 0 = 8sjM83a4… |
| account-usdc-mint | getAccountInfo EPjFWdd5… | SPL token mint (82 bytes) |
| account-pyusd-mint-token-2022 | getAccountInfo 2b1kV6Dk… | Token-2022 mint with extensions |
| account-squads-program | getAccountInfo SQDS4ep6… | executable program |
| account-squads-programdata | getAccountInfo Fy3YMJCv… | the program's data account (other account) |
| account-missing | getAccountInfo HAioGt6j… | random address, no account (value null) |
| account-devnet-multisig-on-mainnet | getAccountInfo 3dnrpPw3… on mainnet | no account on mainnet (value null) |
| devnet-account-multisig | getAccountInfo 3dnrpPw3… on devnet | Squads v4 multisig, 2 of 3, vault 0 = BvshGQBH… |
| devnet-account-vault | getAccountInfo BvshGQBH… on devnet | system-owned wallet (the devnet vault) |
| signatures-/transactions-pyth-vault | last 6 signatures + transactions | Jupiter DCA fills only: no Squads transaction |
| signatures-/transactions-raydium-upgrade-vault | FytDrVzD…, last 6 | Squads executes with the vault as non-signer (multisig tr8rgazU…) |
| signatures-/transactions-pyth-member | 3ouXHhNH… (a Pyth multisig member), last 6 | Squads transactions signed by the address |

| devnet-balance-vault / devnet-token-accounts-vault-token(2022) | getBalance, getTokenAccountsByOwner BvshGQBH… on devnet | 0.01 SOL, no tokens |
| devnet-balance-usdc-holder / devnet-token-accounts-usdc-holder-token(2022) | the same calls for 3XftR1J3… (a devnet wallet holding devnet USDC) | 5.4 SOL; 12 token accounts, one with 3 USDC |
| account-raydium-upgrade-vault / account-raydium-multisig | getAccountInfo FytDrVzD… and tr8rgazU… on mainnet | a vault and the Squads multisig that owns it |

Account calls use `dataSlice` {offset 0, length 2048}, as the app does.
