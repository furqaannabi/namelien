# The money side: accounts, name-routed payments and repayment

Furqaan's part of Namelien: the lending accounts, how customer payments reach Namelien while a loan is open, and how repayments are swept and reported. The underwriting service is in [agents/README.md](../agents/README.md). The ENS name, lock, borrower adapter and dashboard are Apurva's; the adapter's receipt finder is Furqaan's.

## How money moves

```text
customer agent ── x402 HBAR payment ──▶ repayment account   (bob.namelien.eth's Hedera address record points here while a loan is open)
                    (fee paid by facilitator)     │
                                                  │ sweep, paid by the repayment account
                                                  ├──▶ lender: 50% of each inflow, up to what the loan still owes
                                                  └──▶ borrower: the rest
sweeper ── POST /loans/:id/repayments ──▶ underwriting service ── verifies on the mirror, logs to HCS
```

1. **Lending pool:** a dedicated lender account. Only the underwriting service holds its key. It disburses loans and receives repayments.
2. **Repayment account:** one per borrower, controlled by Namelien's repayment key. While a loan is open the borrower's name says "pay me here", and here means this account.
3. **Paying by name:** a file's pay-to can be a name (`bob.namelien.eth`) instead of an account. The resource server reads the name's payment account on every request. The buyer resolves the name on its own and refuses to sign if the 402 challenge asks it to pay any other account.
4. **Sweep:** a separate process keeps the lender's share of everything that arrived, forwards the rest to the borrower, and reports the share to the underwriting service. That service checks the transfer on the mirror node, reduces the debt and marks the loan `repaid`. After that, Apurva's ENS module releases the name.

### Decision: sweep, not a splitter contract

The build plan said to choose by the evening of Dec 3. We use the plan's default, the sweep. **The splitter test was not run.** Reasons:

- Loans and payments are HBAR only (USDC is deferred). The splitter idea was for HTS payments.
- One sweep transaction pays both the lender and the borrower, so the split is still atomic.
- The underwriting service checks each repayment against an exact mirror-node credit to the lender, and a sweep produces exactly that.

The cost is that Namelien controls the repayment account (and the funds in it) between sweeps, which runs every 30 seconds by default. Say so in the README and the demo.

## Where pay-to comes from (ENS)

ENSIP-31 `payment-preference` only lists which assets and chains a name prefers; it does not hold an account. The account to pay is the name's address record for the chosen chain. For HBAR that is the ENSIP-11 record for Hedera testnet's EVM chain, coin type `2147483944` (`0x80000000 | 296`). It holds the repayment account's EVM address, which we map to its `0.0.x` id, because the facilitator only accepts account ids. So **the record Namelien must lock is that address record**. `payment-preference` can also list Hedera HBAR, but redirecting payments depends on the address record.

Code: [paymentRecord.ts](../packages/nextjs/services/namelien/paymentRecord.ts). Set `ENS_UNIVERSAL_RESOLVER` if the ENSv2 deployment on Sepolia is not viem's default.

## Borrower evidence for underwriting

The underwriting service reads each borrower from Apurva's adapter in [ens/](../ens/README.md#borrower-adapter-for-the-underwriting-service) (`GET 127.0.0.1:4031/borrowers/:name`, bearer `NAMELIEN_ADAPTER_TOKEN`), which implements the contract in [agents/README.md](../agents/README.md):

| Field | Source |
| --- | --- |
| `accountId`, `repaymentAccountId` | The name's `eth.namelien.hedera-account` record and its Hedera address record, read on Sepolia |
| `paymentLocked`, `lockReference` | ENSv2 roles on the name's own resolver: the borrower can no longer edit either payment record. The reference is the newest Sepolia transaction that changed the route or permissions |
| `receipts` | Mirror node ([settlements.ts](../ens/src/settlements.ts)): successful transfers into either account in the last 7 days whose fee payer is our facilitator. Only our resource server uses the facilitator, so these are exactly our x402 settlements. Nothing is reported or stored, and restarts lose nothing |

Any failure returns a non-200 status, which the underwriting service treats as "do not lend". **The name must be locked before the loan request**: the underwriting service refuses to lend against an unlocked name, so the lock comes first, not after the loan opens. Each borrower needs its own repayment account, because a payment into a shared one can't be attributed to a name.

## The sweep

Code: [sweep.ts](../agents/src/sweep.ts) (rules, tested), [sweeper.ts](../agents/src/sweeper.ts) (process).

- **What it sweeps:** each repayment account of a loan that was ever funded. It takes everything above a 0.05 HBAR reserve (which covers its own fees), skipping amounts under 0.01 HBAR.
- **Split:** the lender gets `ceil(inflow × 50%)`, capped at what the oldest open loan still owes. The borrower gets the rest. If no loan is open, everything goes to the borrower.
- **Exact credit:** the repayment account is the transaction payer, so the lender's net credit equals the reported share. The underwriting check requires that.
- **Holds:** an account is left alone while any of its loans is `disbursing` or `execution_unknown`, while it is shared by more than one borrower name, or if its accounts overlap with the lender's.
- **No double payments:** the sweep is saved with a fixed transaction ID before it is broadcast. If the outcome is unknown, that account is blocked until the mirror node resolves it. The sweep is never resent: Hedera rejects a transaction more than 180 seconds after its valid start, so a sweep the mirror still hasn't seen after 10 minutes is marked failed and planned again.
- **Reporting:** `422` (mirror lag) or `5xx` means it reports again on the next pass, and that account isn't swept again until the report is accepted. Any other refusal is marked `rejected`, logged, and left for a person to resolve.
- **Balances:** read from the mirror node, because consensus nodes no longer answer `AccountBalanceQuery` (SDK 2.91 rejects it outright). The mirror lags by a few seconds, so a balance older than the account's last sweep is skipped until the mirror catches up.
- **Keys:** the sweeper holds only the repayment key. It reads loans with the API token and never touches the lender key or the facilitator key.

## The loan book on HCS

The underwriting service writes every loan event to its HCS topic:
- the decision: borrower, its accounts, principal, fee, amount owed, revenue evidence hash and reasoning
- human approval, the disbursement intent, the disbursement and each repayment

Only the lender's key can submit to that topic. `yarn agents:book` rebuilds the book from the topic alone, through the mirror node, without the underwriting service ([hcsbook.ts](../agents/src/hcsbook.ts)). It checks that:

- the topic's submit key is the lender account's key, so no one else wrote these events
- each disbursement is a lender → borrower transfer of the principal, and each repayment a repayment account → lender transfer of the reported share, exactly as the mirror shows them
- each message is a complete event (a decision spans several HCS chunks), and each event belongs to a loan with a decision

It prints each loan and the totals (or `--json`), and exits 1 if any check fails.

## Run it on testnet

```sh
# 1. Accounts + HCS topic (funded operator, e.g. from portal.hedera.com). Writes agents/data/testnet.env.
SETUP_OPERATOR_ID=0.0.x SETUP_OPERATOR_KEY=... yarn agents:setup-testnet
#    Copy its sections into agents/.env (plus OPENAI_API_KEY), the root .env and ens/.env.

# 2. Infrastructure, borrower adapter, underwriting API, sweeper, app
yarn infra:up
npm --prefix ens run adapter         # borrower adapter on 127.0.0.1:4031
yarn agents:dev                      # API on 127.0.0.1:4030
yarn agents:sweep                    # or: yarn agents:sweep --once
yarn next:dev

# 3. Apurva: issue bob.namelien.eth with the accounts printed in testnet.env, so its Hedera address
#    record (coin type 2147483944) is the repayment account, and lock it before any loan request.

# 4. The borrower lists a private file paid to its name (or uses /files/upload with HashPack):
SELLER_ACCOUNT_ID=... SELLER_PRIVATE_KEY=... FILE=./brief.md PRICE_HBAR=0.1 PAY_TO=bob.namelien.eth \
  yarn namelien:list-file
#    A customer agent then pays by name:
RESOURCE_URL=http://localhost:3000/api/files/<id>/download PAY_TO_NAME=bob.namelien.eth \
  BUYER_ACCOUNT_ID=... BUYER_PRIVATE_KEY=... yarn x402:buy

# 5. Request a loan (agents/README.md), keep buying, and watch the sweeper repay it.
# 6. Anyone can audit the result from HCS alone:
yarn agents:book
```

Tests: `yarn agents:test` (includes the sweep against the real underwriting service), `npm --prefix ens test` (the adapter and its mirror receipts, checked with the underwriter's own parser) and `yarn next:test` (EVM mapping, pay-by-name refusal).

## Loan economics (one loan, default policy)

An example with the defaults: the borrower sells a file for 0.1 HBAR per download, and one customer download is verified before the loan.

| Step | Amount |
| --- | --- |
| Verified revenue, last 7 days | 0.1 HBAR |
| Credit limit: `min(2 × revenue, 1 HBAR) / 1.05` | 0.19047619 HBAR |
| Principal (at the 0.1 HBAR human-approval threshold, so it executes automatically) | 0.1 HBAR |
| Fee, 5% | 0.005 HBAR |
| Owed | 0.105 HBAR |
| Sweeps at 50% if each download is swept on its own | lender ≈ 0.05, ≈ 0.05, then the remaining ≈ 0.005. Repaid after 3 downloads |
| Borrower receives from those 3 downloads | ≈ 0.195 HBAR (0.3 paid − 0.105 owed − the sweeps' own fees) |

Namelien's revenue is the 0.005 HBAR fee. Its costs per loan:
- at least 4 HCS messages at $0.0008 each: decision, disbursement intent, disbursed, plus one per credited sweep. More if an event is split into chunks.
- one loan transfer.
- two model calls (the underwriter and the reviewer).
- data reads (mirror node and Sepolia RPC), which are free.

The sweep's own fee is paid out of the incoming payments. At these sizes the loan does not cover its own audit trail. That is deliberate: amounts stay tiny for a demo. Break-even principal ≈ `cost per loan / (5% × HBAR price)`. **Before the README is final, replace this example with one real testnet loan:** its HashScan links, the measured fees and the model cost.

## Still open

- **Apurva:** release the record after `repaid`; the dashboard. (bob.namelien.eth is issued with the setup accounts and locked.)
- **All:** a funded run on testnet (step 1 needs an operator account), then record one real loan, one denial and one pending approval.
- **Limitation (from the plan):** a borrower can still give customers its raw account. The lock only covers customers who pay by name, which our buyer and in-app flow do.
