# Helius fixtures

Real responses, recorded 2026-12-06 from Helius (JSON-RPC POST, `getTransfersByAddress`, the API key in the URL query; the key is not in these files).
Used by the History specs (test/features/history).

| File | Call | What it shows |
| --- | --- | --- |
| transfers-vault-mainnet | mainnet host, params `["3AKLyQqJ…3idi", {"limit": 25}]` | the Thresh demo Squad's vault: 3 rows in 2 transactions, all deposits from EtY4…iz8F. One transaction has two rows (0.5 USDC, plus 0.00148844 SOL the sender paid for the vault's token account); `paginationToken` is null (no older page) |
| transfers-devnet-method-not-found | devnet host, params `["3AKLyQqJ…3idi", {"limit": 5}]` | HTTP 200 with a JSON-RPC error body: -32601 "Method not found". The devnet host does not have the method |

Docs: https://www.helius.dev/docs/rpc/gettransfersbyaddress (the method needs a Developer plan or higher).
