# CoinGecko contract check (keyless)

Fetched 2026-12-03T16:37:06.663Z with no API key.
CoinGecko base: https://api.coingecko.com/api/v3. Onchain data came from https://api.geckoterminal.com/api/v2 because keyless access cannot call /onchain; with the hackathon key the same paths sit under https://pro-api.coingecko.com/api/v3/onchain.

- simple-price.json <- https://api.coingecko.com/api/v3/simple/price?ids=solana,usd-coin,bonk&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true (HTTP 200)
- market-chart-sol-30d.json <- https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=30 (HTTP 200)
- coin-by-contract-bonk.json <- https://api.coingecko.com/api/v3/coins/solana/contract/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 (HTTP 200)
- onchain-token-price.json <- https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/So11111111111111111111111111111111111111112,DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 (HTTP 200)
- onchain-token-pools-bonk.json <- https://api.geckoterminal.com/api/v2/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/pools?page=1 (HTTP 200)
- onchain-token-info-bonk.json <- https://api.geckoterminal.com/api/v2/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/info (HTTP 200)
