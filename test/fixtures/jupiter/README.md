# Jupiter fixtures

Real responses, recorded 2026-12-04 from Jupiter's keyless Swap API, Metis v1, on https://lite-api.jup.ag/swap/v1
(read-only calls; nothing was sent). The ALT file was read from Solana mainnet the same day. Routes and prices change:
re-record before trusting the numbers.

| File | Call | What it shows |
| --- | --- | --- |
| quote-sol-usdc | GET /quote, 9,000,000 lamports wrapped SOL to USDC, slippageBps 100 | Meteora DLMM route, 594,010 USDC units out, 588,070 minimum (otherAmountThreshold), price impact "0" |
| quote-sol-usdc-high-impact | GET /quote, a large SOL to USDC amount | priceImpactPct "0.0442…" (a fraction: 4.42%), over the 3% cap |
| quote-error | GET /quote with the same input and output mint | HTTP 400, CIRCULAR_ARBITRAGE_IS_DISABLED, stored as {status, body} |
| swap-instructions-sol-usdc | POST /swap-instructions for quote-sol-usdc, userPublicKey 3AKLyQqJ… (the check vault), wrapAndUnwrapSol true | setup (create token accounts, wrap SOL), Jupiter swap, cleanup (unwrap), one address lookup table |
| alt-2JZhmntscgVeGirVn7mkHYjjAif3Lih2cXYUzeg6epBg | getAddressLookupTable on mainnet | the table's addresses, as {key, addresses} |

The check vault is vault 0 of the Squads multisig DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8 on mainnet.
Tests marked "synthetic" change these answers on purpose (extra accounts to force a transaction buffer, for example).
