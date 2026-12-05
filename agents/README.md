# Namelien underwriting service

Chanchal's lending decision service: verified x402 revenue, Agent Kit v4 underwriting, an independent risk reviewer, enforced HBAR limits, exact human approvals, testnet execution, and HCS decision events. Runs separately from Next.js and the facilitator. It never reads the facilitator key.

## Run locally

Use the repository's Node version (`.nvmrc`, 22.23.4). This directory uses npm and its own lockfile, like `facilitator/`.

```sh
npm --prefix agents ci
npm --prefix agents test
npm --prefix agents run check-types
npm --prefix agents run demo
```

The demo is entirely offline and asserts successful lending, duplicate protection, over-limit rejection, an unlocked route, human approval, and verified repayment. Its model outputs, mirror responses, transfers, ENS attestations and HCS receipts are simulated; it is not testnet evidence.

`yarn agents:check-model` runs a small real underwriting/review check using Bob's authenticated ENS adapter, mirror revenue and verified HCS debt. It sends that public financial evidence to OpenAI and spends model credits, but has no transaction-signing step. It saves the result and token usage in ignored `agents/data/model-check-*.json`. The normal underwriting API also persists per-agent `modelUsage` on its loan records for the economics report.

For a live testnet run, copy `.env.example` to `.env` **inside `agents/`**, supply the dedicated lender/HCS/model credentials and a working team adapter, then run `npm --prefix agents start`. The API binds only to `127.0.0.1:4030`. It does not create accounts, deploy contracts, register ENS names, or create HCS topics. Running live requests spends testnet HBAR and paid model credits. Do not expose this service or its tokens directly to browsers.

## Default credit policy

| Rule | Default |
| --- | --- |
| Currency | Native HBAR only; integer tinybar strings throughout |
| Revenue window | Previous 7 days of successful x402 settlements |
| Revenue-based debt ceiling | Twice verified revenue, less existing debt |
| Maximum borrower debt | 1 HBAR, including the new loan's fee |
| Maximum pool debt | 5 HBAR, including fees and pending reservations |
| Pool cash reserve | 1 HBAR, using the mirror node balance (consensus nodes no longer serve balance queries) |
| Human approval | Required above 0.1 HBAR of new principal |
| Loan fee | 5% of principal, rounded up to a tinybar |
| Adapter/evidence freshness | At most 120 seconds; future timestamps rejected |
| Decision expiry | 5 minutes |

The underwriter may approve less than requested or deny. Requests above the available ceiling are denied before calling a model. The independent risk model may veto. Code rechecks identity, lock reference, debt, liquidity, expiry and approval before every new transfer; neither model can sign or obtain a general transfer tool. Prompt instructions are not the enforcement mechanism.

Example: 0.4 HBAR of verified revenue and no debt gives a maximum new principal of `floor(0.8 / 1.05)` HBAR, subject to cash and pool caps. A 0.05 HBAR loan owes 0.0525 HBAR after its fixed fee. There is no compounding, liquidation or default recovery mechanism.

## Team integration contract

### Apurva + Furqaan: authenticated borrower adapter

`GET ${NAMELIEN_ADAPTER_URL}/bob.namelien.eth`, with `Authorization: Bearer ${NAMELIEN_ADAPTER_TOKEN}`, must return:

```json
{
  "name": "bob.namelien.eth",
  "accountId": "0.0.100",
  "repaymentAccountId": "0.0.200",
  "paymentLocked": true,
  "lockReference": "sepolia:<confirmed-lock-transaction-hash>",
  "observedAt": "2026-12-04T08:00:00.000Z",
  "receipts": [
    {
      "transactionId": "0.0.900-1796370000-000000001",
      "payerAccountId": "0.0.300",
      "payToAccountId": "0.0.100",
      "amountTinybar": "40000000"
    }
  ]
}
```

These are illustrative values. Generate fresh observations from actual ENS state and real successful resource-server settlement receipts. The adapter authenticates the borrower-to-account binding and confirms that the lender controls the payment record, with the resource server's x402 challenge pointing to that same repayment account. The underwriter trusts this adapter's ENS attestation; it does not implement or independently verify the ENSv2 permission lock. Missing adapters and invalid observations fail closed. An unlocked observation may use an empty `lockReference`.

Receipt references must come from the resource server after successful settlement, not from the applicant. Include payments to the borrower's original account and its repayment account. Each receipt must belong to this borrower, including when repayment accounts are pooled. Mirror history independently verifies the transaction's success, recipient credit and customer debit against its exact tinybar amount. Funding, unreferenced inflows, payments from the lender/borrower/repayment accounts, failed transfers, child transactions and duplicate IDs do not count. This is not proof against wash trading or payments from other builder-controlled wallets.

The reader follows mirror pagination and fails on incomplete or looping history. It rejects unsafe JavaScript numeric int64 values rather than rounding them. At most 1,000 receipt references and 50 history pages per account are accepted. SDK transaction IDs (`0.0.x@seconds.nanos`) are normalized to mirror IDs. Accounts must be concrete positive `0.0.x` IDs: resolve any ENS EVM alias to an account ID first.

**Existing marketplace integration still needs team work:** `FileRegistry` supplies the current download route's `payTo`; ENS locking alone cannot redirect it. Change the resource server and ENS-aware buyer together so the client validates that the x402 payment destination matches the resolved payment record. The current facilitator rejects EVM aliases. The underwriting service refuses loans until the adapter attests that this routing and lock are confirmed.

### Borrower-facing backend: create a request

Use the API token only on a trusted server. An applicant supplies only a unique request ID, normalized lowercase ENS name and positive integer amount:

```sh
curl http://127.0.0.1:4030/loans \
  -H "Authorization: Bearer $NAMELIEN_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"requestId":"application-001","borrowerName":"bob.namelien.eth","amountTinybar":"5000000"}'
```

The response includes `id`, `status`, `amountTinybar`, `feeTinybar`, `outstandingTinybar`, `creditLimitTinybar`, `reasoning`, `decisionHash`, `expiresAt`, evidence under `context`, and the transfer `transactionId` when attempted. Status `approved` means the decision passed; `disbursed` means a SUCCESS receipt was obtained. The endpoint automatically executes an approved small loan. Repeating identical terms with the same request ID returns the existing result; different terms return 409. A new ID represents a new loan and consumes remaining credit.

### Outside borrower agents: signed applications

An agent that isn't ours applies without any token: `POST /apply` (deployed at `https://hack.furqaannabi.com/apply`). It signs with the key of the Hedera account its loan goes to, which is the account in its name's `eth.namelien.hedera-account` record. Only Namelien can set that record, so only the account that receives the money and owes the debt can ask for it.

```sh
BORROWER_PRIVATE_KEY=<the account's key> yarn agents:borrow bob.namelien.eth 0.1
```

The script ([scripts/borrow.ts](scripts/borrow.ts)) signs, sends, and follows the loan until it is sent or refused. It reads only `BORROWER_PRIVATE_KEY` (hex for ECDSA, DER for ED25519), never `agents/.env`. To apply from your own code, sign these UTF-8 bytes with the account key (Hedera SDK `PrivateKey.sign`; ECDSA keys sign the keccak-256 hash, as Hedera does) and send the signature as 128 hex characters:

```text
Namelien loan application v1
network: hedera:testnet
request: <requestId>
name: <borrowerName>
amount: <amountTinybar> tinybar
expires: <expiresAt, ISO 8601 UTC, at most 10 minutes ahead>
```

```json
{"request":{"requestId":"app-…","borrowerName":"bob.namelien.eth","amountTinybar":"10000000"},"expiresAt":"2026-12-05T10:05:00.000Z","signature":"…"}
```

The service reads the name through the adapter, takes that account's current key from the mirror node, and checks the signature before reading revenue, calling the models or writing to HCS. It answers with the same loan object as `POST /loans`, and the policy and human approval are unchanged. Sending the same request again, signed afresh, returns its current state; that is how to wait for approval. Refusals: `401` signed by another key or for other terms, `403` the account has a key list or threshold key, `400` expired or malformed, `429` the name applied in the last 2 minutes or the endpoint received more than 30 applications this minute. The decision on HCS carries `applicationSignature` and `applicationExpiresAt`, so anyone can check that the borrower asked for those terms.

### Human operator: exact approval

An operator reviews the immutable returned terms and submits its `decisionHash` using the **separate approval token**:

```sh
curl http://127.0.0.1:4030/loans/application-001/approve \
  -H "Authorization: Bearer $NAMELIEN_APPROVAL_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"decisionHash":"<exact hash from the pending loan>"}'
```

This authorizes the saved borrower, amount, fee and expiry, then revalidates live state before execution. Changing or expiring terms requires a new application. The regular API token cannot approve. Never put the approval token in a public frontend or give it to an autonomous agent.

### Furqaan: repayment sweep callback

After your sweep actually transfers HBAR **from the saved repayment account to the lender**, call:

```sh
curl http://127.0.0.1:4030/loans/application-001/repayments \
  -H "Authorization: Bearer $NAMELIEN_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"transactionId":"<confirmed sweep transaction ID>","amountTinybar":"5250000"}'
```

The service independently verifies the transfer and that it postdates disbursement intent. Customer payments to the repayment account are not themselves loan repayments. A sweep transaction can be credited once globally, to one loan. Partial repayments reduce debt; full principal plus fee marks `repaid`; excess is not credited to another loan. Your sweep still owns revenue splitting, forwarding surplus, and any refund policy. This service never invents or performs those sweeps.

### Apurva: dashboard and ENS release

`GET /loans` returns `{loans, events}`; `GET /loans/:id` returns one loan. Both require the API token. Proxy these through your backend. Display `needs_approval`, `denied`, `disbursed`, `execution_unknown` and `repaid` separately. Each audited event carries its HCS transaction ID and topic sequence number. Show HashScan links for real transaction IDs; an HCS event records our decision and reasoning, not a guarantee of borrower honesty.

Only release ENS payment control after the loan is `repaid` and the repayment event has an HCS reference. This service exposes that state; your ENS module performs the release. It does not claim to transfer ownership of the whole name.

## Persistence and recovery

One process owns `data/book.json`, protected by an exclusive writer lock, atomic rename and fsync. Keep that directory on persistent local storage; never delete it between runs or operate another lender process/key consumer outside this book. Pending approvals reserve both debt and cash until their decision expires. Outstanding and uncertain transfers keep reserving exposure. HCS is an audit trail; this local book is the service's operational source of truth, not an HCS-replayed distributed loan book.

The decision event must reach HCS before a new loan is sent. A fixed transaction ID and disbursement intent are durably saved before broadcast; SDK ID regeneration is disabled. An ambiguous SDK error becomes `execution_unknown` and is never automatically resent. After a crash, `disbursing` is also treated as uncertain. `POST /loans/:id/reconcile` checks the original transaction on the mirror and can mark it disbursed, never create a new transfer. Unconfirmed outcomes remain reserved for operator investigation; there is no automatic debt release based on a missing mirror result.

Before another loan uses the pool, its mirror balance timestamp must include the last attempted loan's consensus timestamp. A missing transaction or a lagging balance stops the request rather than letting back-to-back loans reuse the same cash.

After an HCS outage, retry the original request or call `POST /loans/:id/execute` for an unexpired `approved` loan to flush pending audit events and recheck execution. An expired decision cannot lend. Do not create a new request ID to recover an uncertain transfer. Audit messages may be duplicated if HCS accepted one before a process crash; deduplicate by the event `id`.

A stale `writer.lock` after a hard crash requires operator removal only after verifying the old writer is stopped. Do not start a second copy or roll back the book: doing so loses duplicate protection. This is a testnet demonstration, not production custody infrastructure.

## What remains with the team

The authenticated ENS/settlement adapter, live name lock/release, ENS-aware x402 routing, repayment sweep, dashboard, funded testnet accounts/topic, model credentials and final live recording are separate integration work. Bloxchain, SaucerSwap, USDC and agent identity registration are deferred. See [the recording script](../docs/UNDERWRITING_DEMO.md).
