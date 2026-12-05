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

Requires Node.js **22.23.4** ([`.nvmrc`](.nvmrc)), Yarn, and Docker for local infrastructure.

```sh
yarn install
yarn agents:install
yarn ens:install
yarn agents:demo  # offline lending demo; no keys or funds required
yarn next:dev    # http://localhost:3000
```

For real payments and lending, configure each service's `.env` from its example and follow the [testnet setup](docs/MONEY.md#run-it-on-testnet) and [ENS setup](ens/README.md). You'll need funded Hedera testnet accounts, Sepolia signing access, and an OpenAI API key. Keep private keys server-side and out of Git.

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
