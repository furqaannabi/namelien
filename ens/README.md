# Namelien ENS module

This is Apurva's part of Namelien. It issues borrower subnames under `namelien.eth` on **ENSv2 (Beta) on Sepolia**, and keeps each borrower's payment route locked to Namelien while a loan is open. It uses npm with its own lockfile, like `agents/`.

```sh
npm --prefix ens ci
npm --prefix ens test
npm --prefix ens run show            # namelien.eth status (read-only, no key)
npm --prefix ens run show -- bob     # one borrower's records and lock state
```

To write on-chain, copy `.env.example` to `ens/.env` and add the private key of the wallet that owns `namelien.eth`. Then:

```sh
npm --prefix ens run setup-subregistry   # one-time
npm --prefix ens run issue -- --label bob --borrower 0x<borrower EVM address> \
  --hedera-account 0.0.<borrower> --repayment-account 0.0.<repayment> \
  --endpoint-web https://... --agent-context "..."
```

## What a borrower name contains

| Record | Value | Who can edit it |
| --- | --- | --- |
| Address record, coin type `2147483944` (ENSIP-11, Hedera testnet chain 296) | Repayment account as a Hedera long-zero EVM address | Namelien only (the lock) |
| `payment-preference` data record (ENSIP-31) | `0x0001000002012800`: native HBAR on chain 296 | Namelien only (the lock) |
| `eth.namelien.hedera-account` | Borrower's own account, which receives loans | Namelien only |
| `eth.namelien.loan-status`, `credit-limit-tinybar`, `outstanding-tinybar` | Loan state for the dashboard | Namelien only |
| `agent-context`, `agent-endpoint[mcp\|a2a\|web]` (ENSIP-26) | Borrower's agent endpoints | Borrower |

**Why each borrower has its own resolver:** ENSv2 Permissioned Resolver roles are scoped by record key or coin type, not by name. With a shared resolver, letting one borrower edit `payment-preference` would let it edit every borrower's. So each subname points to its own resolver proxy, deployed through the ENSv2 VerifiableFactory.

**Why the lock holds:** the borrower owns the subname token but has no registry roles (role bitmap `0`). It therefore can't replace the resolver or subregistry, and it holds setter roles only for its ENSIP-26 keys. A dry run on a Sepolia fork confirmed it: as the borrower, changing the payment address, the payment preference, a loan record or the resolver all revert with `EACUnauthorizedAccountRoles`, and granting itself a role reverts with `EACCannotGrantRoles`. Updating its own endpoint succeeds.

**Limits to state openly:** this lock binds what the *name* says. Customers who pay the borrower's raw address bypass it. Namelien holds root roles on every borrower's resolver, so borrowers trust Namelien to release the route after repayment. ENSIP-31 is a draft standard, and Hedera's ERC-7930 encoding here (EIP-155 chain type, chain 296) is our reading of the specs.

## Borrower adapter (for the underwriting service)

`npm --prefix ens run adapter` starts the adapter on `127.0.0.1:4031`. It only reads Sepolia and the Hedera mirror node, and never uses the private key. In `ens/.env`, set `NAMELIEN_ADAPTER_TOKEN` (generate it with `openssl rand -hex 32`) and `NAMELIEN_FACILITATOR_ACCOUNT_ID`, the x402 facilitator's fee-payer account. `yarn agents:setup-testnet` writes both. Then set the **same** adapter token in `agents/.env`, with `NAMELIEN_ADAPTER_URL=http://127.0.0.1:4031/borrowers`.

**`GET /borrowers/<name>.namelien.eth`** (adapter token) returns the contract in [agents/README.md](../agents/README.md#apurva--furqaan-authenticated-borrower-adapter). `accountId` comes from the name's `eth.namelien.hedera-account` record, and `repaymentAccountId` from its Hedera address record. `paymentLocked` is true only if every check passes:

- the resolver is an official ENSv2 Permissioned Resolver
- Namelien holds the payment-record roles
- the borrower can't edit either payment record
- the borrower holds no resolver-wide roles
- the borrower can't replace the resolver or subregistry

`lockReference` is `sepolia:<tx>`, the newest transaction that changed the payment route or permissions. Endpoint edits don't change it, so a borrower updating its URL won't void an approved loan. Everything is read 2 blocks deep, so it reflects confirmed state, and a lagging public RPC node doesn't matter. The lock check reads the resolver's logs in 5,000-block `eth_getLogs` calls; for a provider that allows fewer (Alchemy's free tier: 10), set `NAMELIEN_LOG_CHUNK_BLOCKS`. The first check after a restart then scans every block since `namelien.eth` was set up (16 s at 10 blocks per call on Dec 4), which can outlast the underwriter's 15 s timeout, so request one borrower once after starting the adapter. Later checks read only new blocks. A name that isn't issued returns 404, and any chain error returns 502, which the underwriter treats as "no evidence".

**Receipts** come from the Hedera mirror node, so resource servers report nothing. The facilitator settles every x402 payment for our resource server and nothing else, so each settlement is a `CRYPTOTRANSFER` whose transaction ID (and fee) belongs to the facilitator. The adapter returns every such transfer from the last 7 days into the borrower's own or repayment account, and only where one customer paid the full net credit (see [settlements.ts](src/settlements.ts)). Restarts lose nothing. If the mirror node fails, the adapter returns 502. The underwriter re-verifies each receipt on the mirror node.

Limits: each borrower needs its own repayment account, because a payment into a shared one can't be attributed to a name. A receipt proves that a transfer happened, not that the payer is a real customer, so this doesn't stop wash trading.

Not built yet: lock/release scripts after repayment.
