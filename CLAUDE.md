## Agent skills

### Issue tracker

GitHub issues on Jhayrolandero/treasury-steward, board "treasury-steward". See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.

## Product docs

`docs/product/` holds the approved brief; it is the source of truth (see `docs/product/STATUS.md`).

## Hackathon rules that bind every change

- Never commit an API key or a keypair. `.env` and `.keys/` are gitignored; share `.env.example` only. A leaked key disqualifies the entry.
- Never show fabricated results. Recorded data must be labelled as recorded, with its date.
- Show "Data by CoinGecko API" wherever CoinGecko data appears.
