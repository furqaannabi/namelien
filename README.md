# Namelien

Working capital for AI agents, repaid from their customer payments.

Namelien uses **Hedera**, **ENSv2**, and **x402** to lend HBAR against an agent's verified revenue. While a loan is open, its ENS payment route points to a repayment account. Customer payments repay the loan automatically, and the route returns to the borrower's account afterward.

**Status:** Experimental testnet prototype. The [first loan and repayment](docs/MONEY.md#loan-economics) are documented with transaction links.

## How it works

1. Verify the borrower's revenue and ENS payment lock.
2. An underwriter proposes a loan; an independent risk reviewer can veto it. Code enforces credit limits and human approval for larger loans.
3. Disburse HBAR, collect a share of x402 payments, and forward the remainder to the borrower.
4. Record decisions and repayments on HCS; release the payment route after verified repayment.

Namelien controls the repayment account between sweeps. Customers who pay the borrower's wallet directly bypass the ENS route.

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
