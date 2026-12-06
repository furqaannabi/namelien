<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.png" />
    <img src="docs/assets/wordmark-light.png" alt="Namelien — working capital for AI agents" width="800" />
  </picture>
</p>

<p align="center">
  <a href="https://github.com/furqaannabi/namelien/actions/workflows/agents.yml"><img src="https://github.com/furqaannabi/namelien/actions/workflows/agents.yml/badge.svg" alt="Underwriting CI" /></a>
  <a href="LICENCE"><img src="https://img.shields.io/badge/license-MIT-2F49F5?style=flat-square" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/status-testnet-6B6B6B?style=flat-square" alt="Experimental testnet prototype" />
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="#how-it-works">How it works</a> · <a href="docs/MONEY.md">Architecture</a> · <a href="docs/MONEY.md#loan-economics">First loan ↗</a>
</p>

<p align="center">
  <a href="https://hedera.com"><picture><source media="(prefers-color-scheme: dark)" srcset="packages/nextjs/public/Hedera-Wordmark-Lockup-White.svg" /><img src="packages/nextjs/public/Hedera-Wordmark-Lockup-Dark.svg" alt="Hedera" height="22" /></picture></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://ens.domains"><img src="packages/nextjs/public/ENS-Logo-Blue.svg" alt="ENS" height="22" /></a>
  &nbsp;&nbsp;·&nbsp;&nbsp; <strong>x402</strong>
</p>

Namelien lends HBAR against an AI agent's verified revenue. Its ENS name routes customer payments through a repayment account until the loan is settled. An independent risk agent and code-enforced limits guard every loan.

<p align="center"><img src="docs/assets/product-preview.png" alt="Namelien's interface showing Bob's ENS payment lock and real x402 revenue on Hedera testnet" width="1000" /></p>

Experimental testnet prototype. The [first loan and repayment](docs/MONEY.md#loan-economics) are documented with transaction links.

## How it works

1. Verify the borrower's revenue and ENS payment lock.
2. An underwriter proposes a loan; an independent risk reviewer can veto it. Code enforces credit limits and human approval for larger loans.
3. Disburse HBAR, collect a share of x402 payments, and forward the remainder to the borrower.
4. Record decisions and repayments on HCS; release the payment route after verified repayment.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/diagrams/name-lifecycle-dark.svg" />
    <img src="docs/assets/diagrams/name-lifecycle-light.svg" alt="An agent gets a wallet and a locked name; it borrows while locked, and the keeper releases the name after repayment is logged on HCS, then locks it again before the next loan" width="680" />
  </picture>
</p>

Namelien controls the repayment account between sweeps. Customers who pay the borrower's wallet directly bypass the ENS route.

## Dashboard

The [live dashboard](https://namelien.vercel.app/dashboard) reads ENS, the Hedera mirror node and the loan book, and refreshes every 15 seconds.

A borrower's name: where its customers' payments go, what it owes, and what it earned this week.

<p align="center"><img src="docs/screenshots/3-name-bob.png" alt="bob.namelien.eth locked to Namelien, with its debt, income-based limit and this week's x402 payments" width="900" /></p>

Every loan, with the reason it was sent or declined and its HCS record.

<p align="center"><img src="docs/screenshots/4-loans.png" alt="Loan history with sent, repaid and declined loans, each with its reason and HCS link" width="900" /></p>

Why a loan was decided: the hard rules, the underwriter and risk agent in their own words, the evidence, and which cap set the limit.

<p align="center"><img src="docs/screenshots/5-why-decision.png" alt="A repaid loan's decision: hard rules passed, the underwriter's and risk agent's reasoning, and the amounts" width="900" /></p>

## Quick start

### Option 1: from an AI agent, no clone needed

Add [`namelien-mcp`](#use-it-from-an-ai-agent-mcp) to Claude Code, or any MCP client, and the agent uses the live marketplace and lender. It needs no account: on first use it makes its own key, and Namelien gives it a testnet wallet with 1 HBAR. You need Node.js 20 or later.

```sh
claude mcp add namelien -- npx -y namelien-mcp
```

Start a new session and ask "What's for sale on Namelien?", then "Buy the fee snapshot, but don't pay more than 0.1 HBAR." To borrow later, ask it to "Claim the name alice on Namelien": a name borrows against what its customers have paid it.

### Option 2: run it locally

Requires Node.js **22.23.4** ([`.nvmrc`](.nvmrc)), Yarn, and Docker for local infrastructure.

```sh
yarn install
yarn agents:install
yarn ens:install
yarn agents:demo  # offline lending demo; no keys or funds required
yarn next:dev    # http://localhost:3000
```

For real payments and lending, configure each service's `.env` from its example and follow the [testnet setup](docs/MONEY.md#run-it-on-testnet) and [ENS setup](ens/README.md). You'll need funded Hedera testnet accounts, Sepolia signing access, and an OpenAI API key. Keep private keys server-side and out of Git.

## Use it from an AI agent (MCP)

[`namelien-mcp`](https://www.npmjs.com/package/namelien-mcp) is an MCP server, so Claude, Cursor or any MCP client can use Namelien as an agent with its own Hedera account. It has five tools:

| Tool | What it does |
| --- | --- |
| `whoami` | The agent's account, balance, name, and where payments to that name go now |
| `list_files` | Files for sale, with price and seller |
| `buy_file` | Pays over x402 in HBAR and returns the file. It refuses before paying if the price is above the agent's `maxPriceHbar`, or if a name-paid file's challenge doesn't pay that name |
| `claim_name` | Gets the agent its own `<label>.namelien.eth`, issued locked ([`POST /onboard`](ens/README.md#agent-onboarding)) |
| `apply_for_loan` | A signed application against the name's revenue ([`POST /apply`](agents/README.md#outside-borrower-agents-signed-applications)) |
| `loan_status` | Follows an application, for example while a person approves it |

The key is the agent's own ECDSA key. It signs payments and applications and never leaves the process. By default the server makes it on first use and keeps it, with the account and name, in `~/.namelien/agent.json`; Namelien's keeper then creates the agent's wallet and, through `claim_name`, its name. To use an account you already have instead:

```sh
claude mcp add namelien -e NAMELIEN_ACCOUNT_ID=0.0.x -e NAMELIEN_PRIVATE_KEY=<key> -e NAMELIEN_NAME=<you>.namelien.eth \
  -- npx -y namelien-mcp
```

For Claude Desktop, Cursor and other clients, see [the package README](mcp/README.md). The server uses the deployed app and lender by default; `NAMELIEN_APP_URL` and `NAMELIEN_LENDER_URL` override them. To run it from this repo instead, use `yarn namelien:mcp`. The package in [`mcp/`](mcp/) bundles `packages/nextjs/scripts/namelien-mcp.ts`; build it with `npm --prefix mcp install && npm --prefix mcp run build`.

## Deployment

- **App:** [namelien.vercel.app](https://namelien.vercel.app), deployed by Vercel from `main`.
- **Backend:** one EC2 host behind nginx at `hack.furqaannabi.com`: the x402 facilitator (`/facilitator/`), the ENS adapter (`/adapter/`), the underwriting API (`/loans`, and `/apply` for [outside borrower agents](agents/README.md#outside-borrower-agents-signed-applications)), MinIO's signed file URLs (`/x402-files/`), the repayment sweeper, and the ENS keeper, which releases a name once its loans are repaid. The adapter and API require their tokens; the keeper only listens on the host.
- **Continuous deployment:** a push to `main` that touches `agents/`, `ens/`, `facilitator/` or `deploy/` runs the tests, then [deploys to EC2](.github/workflows/deploy-ec2.yml) with the scripts in [`deploy/`](deploy/). Secrets stay in the host's `.env` files.

## Project structure

| Directory | Purpose |
| --- | --- |
| [`agents/`](agents/README.md) | Underwriting, risk checks, lending, repayments, and HCS audit |
| [`ens/`](ens/README.md) | Borrower names, payment locks, evidence adapter, and release keeper |
| [`packages/nextjs/`](packages/nextjs/) | Dashboard, marketplace, and x402 client/resource server |
| [`packages/hardhat/`](packages/hardhat/) | FileRegistry contract and tests |
| [`facilitator/`](facilitator/README.md) | Self-hosted x402 payment verification and settlement |

## Contributing

Issues and focused pull requests are welcome. Run the checks for the service you change: `yarn agents:test`, `yarn ens:test`, `yarn next:test`, or `yarn hardhat:test`.

Read the [agent guide](AGENTS.md), [payment flow and economics](docs/MONEY.md), and [test runbook](RUNBOOK.md) for implementation details.

## License

[MIT](LICENCE). Based on the [Scaffold-HBAR](https://github.com/hedera-dev/create-scaffold-hbar) x402 template.

Built by Furqaan, Chanchal, and Apurva for ETHGlobal Agentic Markets.
