# Namelien

Working capital for AI agents, secured by their ENS names. Built for ETHGlobal Agentic Markets (Dec 3–6, 2026) by Furqaan, Chanchal and Apurva.

An agent that sells over x402 borrows HBAR against what its customers pay it. While the loan is open, the agent's ENS name sends those payments to a repayment account that Namelien controls. Namelien keeps a share of each payment until the loan is repaid, then gives the name back.

Plan, prizes and demo script: [docs/NAMELIEN.md](docs/NAMELIEN.md).

## How Namelien works

```text
customer agent ── resolves bob.namelien.eth (Sepolia) ── pays the x402 price in HBAR ──▶ repayment account
                                                                                            │ sweep, every 30 s
bob.namelien.eth ── asks for a loan ──▶ underwriting service                                ├──▶ lender: 50% until repaid
                                          │ reads: borrower adapter (ENS lock + receipts)   └──▶ bob: the rest
                                          │ decides: underwriter + risk reviewer + policy caps
                                          ├──▶ lender account sends the loan
                                          └──▶ every event to HCS ──▶ anyone rebuilds the book: yarn agents:book
```

1. **Name and lock** (ENS, Apurva). Each borrower gets `<agent>.namelien.eth` on Sepolia (ENSv2), with its own resolver. Its Hedera address record (ENSIP-11, coin type `2147483944`) names the repayment account. ENSv2 roles let Namelien change that record and stop the borrower from changing it. See [ens/README.md](ens/README.md).
2. **Paying by name** (x402, Furqaan). A file's price can be paid to a name. The resource server reads the name's payment account on every request. The buyer resolves the name itself and refuses to sign a payment to any other account. Our self-hosted facilitator pays the Hedera fee.
3. **Deciding** (agents, Chanchal). See [How the agent decides](#how-the-agent-decides).
4. **Lending and repayment** (Furqaan). The lender account sends the loan. A sweeper keeps 50% of each payment that reaches the repayment account, up to what is owed, and forwards the rest to the borrower. It then reports the share, and the service checks it on the mirror node and marks the loan repaid. See [docs/MONEY.md](docs/MONEY.md).
5. **Audit** (HCS). Every decision, disbursement and repayment goes to an HCS topic that only the lender's key can write. `yarn agents:book` rebuilds the loan book from that topic alone and checks each transfer against the mirror node.

**What borrowers trust us with:** between sweeps, the repayment account and the money in it are Namelien's. A borrower can still give customers its raw account; the lock only covers customers who pay by name, as our buyer and in-app flow do.

### How the agent decides

1. **Evidence.** The borrower adapter returns the name's accounts and lock status, read on Sepolia, plus x402 receipts from the last 7 days. The receipts are transfers into the borrower's accounts that our facilitator paid the fee for, found on the mirror node. The underwriting service re-verifies every receipt on the mirror node, and adds the borrower's debt and the pool's cash.
2. **Hard ceiling, in code.** A borrower can owe at most 2× its verified revenue, 1 HBAR in all, and the pool at most 5 HBAR, keeping 1 HBAR in reserve. An unlocked name, stale evidence, no verified revenue or a request above the ceiling is denied before any model runs.
3. **Two models.** The underwriter model reads the evidence through a read-only Hedera Agent Kit tool and proposes an amount no larger than the request or the ceiling, with its reasoning. An independent risk model can veto. Neither can sign or move money.
4. **Checks before money moves.** Loans above 0.1 HBAR wait for a human approval. Code rechecks the lock, debt, cash and expiry, logs the decision to HCS, then sends the loan with a fixed transaction ID so a retry can never pay twice.

Full policy and API: [agents/README.md](agents/README.md).

### Services

| Service | Port | Start |
| --- | --- | --- |
| Marketplace and x402 resource server (Next.js) | 3000 | `yarn next:dev` |
| x402 facilitator, MinIO | 4020, 9000 | `yarn infra:up` |
| Underwriting API | 4030 | `yarn agents:dev` |
| Borrower adapter (ENS lock and receipts) | 4031 | `npm --prefix ens run adapter` |
| Sweeper | none | `yarn agents:sweep` |

## Setup (Hedera testnet and Sepolia)

You need Node 22 (`.nvmrc`), Yarn, Docker, and a funded Hedera testnet account ([portal.hedera.com](https://portal.hedera.com)).

```sh
# 1. Install
yarn install && yarn agents:install && npm --prefix ens ci

# 2. Create the lender, repayment, borrower, customer and facilitator accounts and the HCS topic.
#    This writes agents/data/testnet.env, with one section per .env file (all keys: testnet-accounts.json).
SETUP_OPERATOR_ID=0.0.x SETUP_OPERATOR_KEY=... yarn agents:setup-testnet
cp .env.example .env && cp packages/nextjs/.env.example packages/nextjs/.env
cp agents/.env.example agents/.env && cp ens/.env.example ens/.env
#    Paste each section of testnet.env into its file. Then set OPENAI_API_KEY in agents/.env and
#    NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID in packages/nextjs/.env.

# 3. Issue the borrower's name with the accounts printed in testnet.env, and lock it before any
#    loan request (needs the namelien.eth owner key; see ens/README.md).

# 4. Start everything, one terminal each
yarn infra:up
npm --prefix ens run adapter
yarn agents:dev
yarn agents:sweep
yarn next:dev
```

A dedicated Sepolia RPC in `ENS_RPC_URL` (packages/nextjs/.env) makes name lookups reliable. Keep the public one in the adapter's `SEPOLIA_RPC_URL` unless your plan allows wide `eth_getLogs` ranges: free tiers usually don't, and the lock check scans the resolver's logs. `FileRegistry` is already deployed on testnet ([deployedContracts.ts](packages/nextjs/contracts/deployedContracts.ts)); to deploy your own, see [Deploy and verify `FileRegistry`](#deploy-and-verify-fileregistry).

### Demo run

```sh
# The borrower lists a file that customers pay to its name
SELLER_ACCOUNT_ID=<bob> SELLER_PRIVATE_KEY=... FILE=./brief.md PRICE_HBAR=0.1 PAY_TO=bob.namelien.eth \
  yarn namelien:list-file
# A customer pays by name (repeat to build revenue)
RESOURCE_URL=http://localhost:3000/api/files/<fileId>/download PAY_TO_NAME=bob.namelien.eth \
  BUYER_ACCOUNT_ID=... BUYER_PRIVATE_KEY=... yarn x402:buy
# The borrower asks for a loan
curl http://127.0.0.1:4030/loans -H "Authorization: Bearer $NAMELIEN_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"requestId":"loan-001","borrowerName":"bob.namelien.eth","amountTinybar":"10000000"}'
# Keep buying: the sweeper repays the loan. Then audit it from HCS alone:
yarn agents:book
```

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
- two agents (underwriter and reviewer), each with an evidence-tool step and a structured-decision step. Actual token usage is saved in the loan's `modelUsage`.
- data reads (mirror node and Sepolia RPC), which are free.

The sweep's own fee is paid out of the incoming payments. At these sizes the loan does not cover its own audit trail. That is deliberate: amounts stay tiny for a demo. Break-even principal ≈ `cost per loan / (5% × HBAR price)`. **Still to do:** replace this example with one real testnet loan, with its HashScan links, the measured fees and the model cost.

---

This repo starts from the Scaffold-HBAR `x402-pay-per-use` template. The template's original README follows.

# x402 Pay-Per-Use Template (Hedera)

Pay-per-download file marketplace on Hedera using [x402](https://x402.org/): private **MinIO** storage, self-hosted **x402 facilitator**, and on-chain **FileRegistry** metadata.

CLI key: `x402-pay-per-use` (branch `templates/x402-pay-per-use`).

```bash
npx scaffold-hbar@latest --template x402-pay-per-use
```

General Scaffold-HBAR setup: [Scaffold HBAR on Hedera](https://docs.hedera.com/solutions/tools/scaffold-hbar/index). Step-by-step verification: [`RUNBOOK.md`](RUNBOOK.md).

## Disclaimer

This template—including **contracts, frontend, facilitator, and tooling**—is **experimental** and **not audited**. Use testnets and small amounts only.

Sellers upload files to private **MinIO** storage and register them on-chain with `FileRegistry`. Buyers pay in **HBAR** via **HashPack**; a self-hosted **x402 Hedera facilitator** verifies and settles each payment on testnet before the resource server issues a short-lived download URL.

## Prerequisites

- [Node.js](https://nodejs.org/) ≥ 22.23.4 and < 23 — see [Node.js version](#nodejs-version)
- Yarn (default; required if you clone this repo) or npm if you scaffolded with the CLI. For Yarn, install via Corepack: `corepack enable && corepack prepare yarn@stable --activate`
- [Git](https://git-scm.com/)
- [Docker](https://docs.docker.com/get-docker/) + Docker Compose (MinIO and self-hosted facilitator)
- A funded **ECDSA** Hedera testnet account for contract deploy and facilitator fee-payer duties

## Node.js version

Use Node **≥ 22.23.4 and < 23** for `yarn install`, Hardhat, the Next.js app, and the facilitator image. `.nvmrc` pins 22.23.4, so `nvm use` (or `fnm use`) picks it up, and CI reads the same file.

Node 20 is end-of-life and has no vendor fix for the 2026-10-21 runtime advisories. The 22.x line is what this template is pinned to and tested on; Node 24.22.1+ and 26.12.1+ carry the same fixes if you prefer a newer line.

The facilitator image is `node:22.23.4-alpine`.

## Quick start

1. Install dependencies:

```bash
yarn install
```

2. Copy environment files:

```bash
cp .env.example .env
cp packages/nextjs/.env.example packages/nextjs/.env
```

3. Configure the facilitator fee-payer in root `.env` (see [Why the facilitator needs a private key](#why-the-facilitator-needs-a-private-key)):
   `FACILITATOR_ACCOUNT_ID` and `FACILITATOR_PRIVATE_KEY`. Fund that account with testnet HBAR from the [Hedera Portal faucet](https://portal.hedera.com/faucet).

4. Set `NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID` in `packages/nextjs/.env` (WalletConnect / HashPack).

5. Deploy `FileRegistry` to Hedera testnet:

```bash
yarn hardhat:account:generate   # or: yarn hardhat:account:import
yarn hardhat:deploy --network hederaTestnet
```

6. Start local infra and the app:

```bash
yarn infra:up        # MinIO :9000 / :9001, facilitator :4020
yarn next:dev        # http://localhost:3000
```

7. Connect **HashPack** in the header, upload a file, set a price, then pay for a private download from the file detail page.

Step-by-step verification (curl, facilitator health checks, CLI buyer script) is in [`RUNBOOK.md`](RUNBOOK.md).

## How it works

1. **Upload** — the browser gets a presigned MinIO PUT URL from `POST /api/files/upload`, PUTs the bytes to MinIO, then registers metadata on `FileRegistry` via a native Hedera `ContractExecuteTransaction` signed in HashPack (`hedera_signAndExecuteTransaction`).
2. **List / browse** — the marketplace calls on-chain `getFileCount()` + `getFiles(offset, limit)` (view reads via JSON-RPC). It does **not** scan `FileRegistered` logs — Hedera JSON-RPC limits `eth_getLogs` to a 7-day window.
3. **Download (public)** — `GET /api/files/:id/download` returns a presigned GET URL with no payment.
4. **Download (private)** — the same route returns `402 Payment Required`; the x402 client builds a native Hedera `TransferTransaction`, your connected **HashPack** session **partially signs** it (authorizing the HBAR debit), the facilitator **co-signs as fee payer**, submits the transaction to Hedera, and the server responds with a presigned URL plus a `PAYMENT-RESPONSE` receipt.

One **HashPack** WalletConnect session (via Reown AppKit, **`hedera` namespace only**) covers both registry writes and x402 payments — no second wallet connection and no separate EVM (`eip155`) signing path.

## Why the facilitator needs a private key

Hedera x402 payments are **native transfers**, not EVM contract calls. HashPack can sign the buyer’s side of that transfer, but it cannot pay Hedera network fees or broadcast the transaction on its own in this flow.

The self-hosted facilitator holds an **ECDSA fee-payer account** (`FACILITATOR_ACCOUNT_ID` + `FACILITATOR_PRIVATE_KEY`) so it can:

1. **Advertise** which account sponsors fees (`GET /supported` → `extra.feePayer`).
2. **Verify** the buyer’s partially signed transfer matches the `402` challenge.
3. **Settle** by adding the fee-payer signature, paying the network fee from its HBAR balance, and submitting the transaction to consensus.

The buyer only authorizes moving their HBAR to the seller’s `payTo` account. The facilitator never custodies buyer funds — it can only co-sign a transfer the buyer already approved.

The Next.js app does **not** need this private key. It only calls `FACILITATOR_URL`. Keep `FACILITATOR_PRIVATE_KEY` in server-side env (root `.env` for Docker, or `facilitator/.env` when running the service standalone), never in the browser.

## Environment variables

| Location | Key variables |
| --- | --- |
| Root `.env` | `MINIO_ROOT_*`, `S3_BUCKET`, `FACILITATOR_ACCOUNT_ID`, `FACILITATOR_PRIVATE_KEY` (fee payer — see above), `X402_NETWORK` |
| `packages/nextjs/.env` | `FACILITATOR_URL`, `X402_NETWORK`, `NEXT_PUBLIC_X402_NETWORK`, `S3_*`, `HEDERA_RPC_URL`, optional `FILE_REGISTRY_ADDRESS`, optional `FILE_REGISTRY_HEDERA_CONTRACT_ID` / `NEXT_PUBLIC_FILE_REGISTRY_HEDERA_CONTRACT_ID` |
| `facilitator/.env` | Same fee-payer credentials when running the facilitator outside Docker |

Full tables: [`RUNBOOK.md` — Environment variables](RUNBOOK.md#environment-variables).

## Deploy and verify `FileRegistry`

Deployer and facilitator accounts must be **ECDSA** and funded with testnet HBAR.

```bash
yarn hardhat:deploy --network hederaTestnet
yarn hardhat:verify:testnet
```

This regenerates `packages/nextjs/contracts/deployedContracts.ts` with:

- **`address`** — EVM address (`0x…`) used for JSON-RPC reads and HashScan links
- **`hederaContractId`** — native Hedera contract id (`0.0.x`) resolved from the mirror node after deploy; required for HashPack native contract executes

Verified contracts appear on [Hashscan (testnet)](https://hashscan.io/testnet).

## Useful commands

| Command | Purpose |
| --- | --- |
| `yarn infra:up` / `yarn infra:down` | Start or stop MinIO + facilitator |
| `yarn infra:logs` | Follow Docker container logs |
| `yarn hardhat:test` | Run `FileRegistry` contract tests |
| `yarn x402:buy` | Node agent buyer script (see `RUNBOOK.md`) |
| `yarn facilitator:check-types` | Type-check the facilitator service |

## Caveats

- **HashPack only** — the demo uses Reown AppKit with HashPack on the native **`hedera`** WalletConnect namespace. MetaMask and the dev burner wallet are not supported in this template.
- **Native Hedera signing** — registry writes and x402 payments both go through HashPack’s native Hedera APIs (`hedera_signAndExecuteTransaction` / `hedera_signTransaction`), not wagmi `eth_sendTransaction`.
- **ECDSA accounts** — buyers and the facilitator fee payer must use ECDSA keys (not ED25519).
- **HBAR balance** — buyers need testnet HBAR for each private download; the facilitator account needs HBAR to sponsor network fees.
- **Testnet settlement** — MinIO and the facilitator run locally, but payments settle on Hedera **testnet** (or mainnet if you change `X402_NETWORK`). The local Hedera fork is not used for x402.
- **Hedera JSON-RPC log limits** — `eth_getLogs` is capped to a 7-day range on Hedera; the marketplace lists files via `getFiles` instead of event scanning.
- **Node.js** — ≥ 22.23.4 and < 23, including the facilitator image. See [Node.js version](#nodejs-version).
- **Docker** — required for `yarn infra:up`.
- **No on-chain privacy** — payment amounts and accounts are visible on HashScan.
- **Package churn** — pin `@x402/hedera` / `@x402/core` versions; APIs may change between releases.
- **External facilitator** — optional: point `FACILITATOR_URL` at a hosted service instead of the local Docker facilitator.

## Project layout

- **`packages/hardhat`** — `FileRegistry` contract, deploy scripts, tests
- **`packages/nextjs`** — Next.js resource server (`/api/files/*`), marketplace UI, x402 client (HashPack)
- **`facilitator/`** — self-hosted x402 Hedera facilitator (verify / settle)
- **`docker-compose.yml`** — MinIO + facilitator for local development

## Links

- [x402](https://x402.org/)
- [Hedera Documentation](https://docs.hedera.com/)
- [Hashscan](https://hashscan.io/) — block explorer
- [Hedera Portal faucet](https://portal.hedera.com/faucet)
- [scaffold-hbar](https://github.com/hedera-dev/create-scaffold-hbar) — CLI
