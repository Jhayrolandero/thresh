# CoinGecko fixtures

## Swap-token lookups

Real responses, recorded 2026-12-04 from the CoinGecko Pro API (https://pro-api.coingecko.com/api/v3). Used to resolve
the token a rule's swap action names (test/features/rules/application/resolve-swap-token.spec.ts).

| File | Call | What it shows |
| --- | --- | --- |
| search-jup, search-pepe, search-bonk | GET /search?query=… | coins matching the query, best known first |
| coin-jupiter-exchange-solana | GET /coins/jupiter-exchange-solana (sections off) | JUP on Solana: mint JUPyiwrY…DvCN, 6 decimals |
| coin-jupiter | GET /coins/jupiter | "Jupiter Project", also JUP, no Solana token |
| coin-pepe, coin-based-pepe | GET /coins/pepe, /coins/based-pepe | two PEPE coins, neither with a Solana token |
| coin-bonk | GET /coins/bonk | BONK on Solana: mint DezXAZ8z…B263, 5 decimals |
| coin-by-contract-jup | GET /coins/solana/contract/JUPyiwrY…DvCN | the coin at that mint |

Recorded 2026-12-04 for the Market today tile: `global-market-cap-chart` is GET /global/market_cap_chart?days=1&vs_currency=usd (a paid-plan endpoint; our key gets HTTP 200): `market_cap_chart.market_cap` is 24 hourly `[unix ms, total crypto market cap in USD]` pairs.

A mint CoinGecko does not know answers HTTP 404 (seen for W6G1dJmV…, a wallet, 2026-12-04). The other files here
were recorded earlier for the dashboard; see the specs that load them.
