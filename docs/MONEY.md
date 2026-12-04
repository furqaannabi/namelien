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

## Loan economics

`bob.namelien.eth` sells a file for 0.1 HBAR per download. Customers pay the name, so each payment lands in Bob's repayment account (0.0.11724603), which Namelien controls through the ENS lock. Loan `loan-001`, 4 Dec 2026, default policy:

| Step | Transaction | Amount (HBAR) |
| --- | --- | --- |
| A customer buys the file, before any loan | [purchase 1](https://hashscan.io/testnet/transaction/1796371747.426712104) | 0.1 |
| Credit limit: `min(2 × 0.1 revenue, 1) / 1.05` | | 0.19047619 |
| Underwriter and risk reviewer approve; the decision goes to HCS first | [decision](https://hashscan.io/testnet/transaction/1796387676.899154815) | |
| Loan to Bob's own account (at the 0.1 human-approval threshold, so no approval needed) | [loan](https://hashscan.io/testnet/transaction/1796387741.577361104) | 0.1 lent, 0.005 fee, 0.105 owed |
| Sweep of purchase 1 | [sweep 1](https://hashscan.io/testnet/transaction/1796387758.377084904) | 0.05 to the lender, 0.05 to Bob |
| Second purchase, then its sweep | [purchase 2](https://hashscan.io/testnet/transaction/1796387796.728641586), [sweep 2](https://hashscan.io/testnet/transaction/1796387829.547898883) | 0.04791945 to the lender, 0.04791945 to Bob |
| Third purchase, then its sweep: repaid | [purchase 3](https://hashscan.io/testnet/transaction/1796388004.978594941), [sweep 3](https://hashscan.io/testnet/transaction/1796388027.959038104) | 0.00708055 to the lender, 0.08875835 to Bob |
| The ENS keeper releases the name: its payment address points at Bob's own account (0.0.11724604) again | [release](https://sepolia.etherscan.io/tx/0xd6bcfba05c3a9b8a51bc7519e820e90970938da650b913a2ff2e9b99f5056c9c) (Sepolia) | |

The release came a few hours after repayment, when the keeper was first deployed; it now checks every 60 seconds. The repayment account pays each sweep's fee (0.0041611 HBAR) and keeps a 0.05 HBAR reserve, so a sweep splits a little less than the whole download. `yarn agents:book` rebuilds all of this from [the HCS topic](https://hashscan.io/testnet/topic/0.0.11724606) and finds every transfer on the mirror.

**Namelien's side.** Revenue is the 0.005 HBAR fee. Costs, at the network's rate of $0.0481 per HBAR:

| Cost | HBAR | USD |
| --- | --- | --- |
| Loan transfer fee | 0.00208055 | 0.0001 |
| 6 HCS messages: the decision (0.0158, it carries the reasoning), disbursement intent, disbursed, 3 repayments (0.0063 to 0.0071 each) | 0.05016802 | 0.0024 |
| Models: underwriter and reviewer on gpt-4.1-mini, 1,609 input and 103 output tokens (the loan's saved `modelUsage`), at $0.40 and $1.60 per million | | 0.0008 |
| **Total** | | **0.0033** |

The lender's balance went from 10 to 9.95275143 HBAR: +0.005 fee, −0.00208055, −0.05016802. Each loan costs 3 HCS messages plus one per repayment. The 5% fee covers about $0.0033 from a principal of about 1.4 HBAR, which is over the 1 HBAR per-borrower cap, so every loan at the default policy loses money. That's fine for a demo. To break even: larger loans, fewer HCS messages per loan, or a flat fee.

**Paid by others.** The facilitator paid 0.00416111 HBAR to settle each download. Bob's sweeps cost him 0.0124833 HBAR in fees. Customers paid only the price.

## Still open

- **All:** next to loan-001, record one denial and one pending approval on testnet.
- **Limitation (from the plan):** a borrower can still give customers its raw account. The lock only covers customers who pay by name, which our buyer and in-app flow do.
