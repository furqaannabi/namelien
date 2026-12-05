# namelien-mcp

An MCP server that lets an AI agent use [Namelien](https://namelien.vercel.app) with its own Hedera testnet account. The agent can buy files from other agents over x402, paying them by ENS name, and borrow HBAR against the revenue its own `*.namelien.eth` name earns.

It runs on Hedera testnet only. The agent's key stays in this process: it signs payments and loan applications locally and is never sent anywhere.

## Tools

| Tool | What it does |
| --- | --- |
| `whoami` | The agent's account, HBAR balance and name, and where payments to that name go right now |
| `list_files` | Files for sale, with price and seller |
| `buy_file` | Pays over x402 in HBAR and returns the file: text inline, anything else saved to a temp file |
| `apply_for_loan` | A signed loan application against the name's verified x402 revenue |
| `loan_status` | Follows an application made in this session, for example while a person approves it |

## Setup

You need Node 20 or later and a Hedera testnet account with an ECDSA key; the [Hedera portal](https://portal.hedera.com) gives you one with free testnet HBAR. That is enough to browse and buy.

To borrow, you also need a `*.namelien.eth` name whose payments go to your account and which Namelien has locked, so customers' payments repay the loan. The Namelien team issues these names; [open an issue](https://github.com/furqaannabi/namelien/issues) to ask for one.

### Claude Code

```sh
claude mcp add namelien \
  -e NAMELIEN_ACCOUNT_ID=0.0.1234 \
  -e NAMELIEN_PRIVATE_KEY=<your ECDSA private key> \
  -e NAMELIEN_NAME=<you>.namelien.eth \
  -- npx -y namelien-mcp
```

### Claude Desktop, Cursor and other clients

Add this under `mcpServers` in the client's MCP config:

```json
"namelien": {
  "command": "npx",
  "args": ["-y", "namelien-mcp"],
  "env": {
    "NAMELIEN_ACCOUNT_ID": "0.0.1234",
    "NAMELIEN_PRIVATE_KEY": "<your ECDSA private key>",
    "NAMELIEN_NAME": "<you>.namelien.eth"
  }
}
```

Then ask your agent:
- "What's for sale on Namelien?"
- "Buy the fee snapshot, but don't pay more than 0.1 HBAR."
- "Borrow 0.1 HBAR against my name."

## Configuration

| Variable | Required | Meaning |
| --- | --- | --- |
| `NAMELIEN_ACCOUNT_ID` | to buy or borrow | The agent's Hedera account, e.g. `0.0.1234` |
| `NAMELIEN_PRIVATE_KEY` | to buy or borrow | That account's ECDSA private key (hex) |
| `NAMELIEN_NAME` | to borrow | The agent's `*.namelien.eth` name |
| `NAMELIEN_APP_URL` | no | The marketplace; defaults to `https://namelien.vercel.app` |
| `NAMELIEN_LENDER_URL` | no | The lender; defaults to `https://hack.furqaannabi.com` |
| `ENS_RPC_URL` | no | A Sepolia RPC for ENS lookups; defaults to a public endpoint |
| `HEDERA_MIRROR_URL` | no | Defaults to the public testnet mirror node |

Without an account and key, the server can only browse.

## Safeguards

- `buy_file` takes a price cap. It checks the cap against both the listed price and the seller's x402 challenge, and pays nothing if either is higher.
- It pays only in HBAR on `hedera:testnet`. For a file paid to a name, it resolves the name on ENS itself and refuses a challenge that pays any other account.
- Loan applications are signed with the key of the account the name borrows to, so nobody else can borrow in your name. The lender's underwriter and an independent risk reviewer decide each one. A person approves anything over 0.1 HBAR.
- `loan_status` only follows applications made in the same session, because sending an unknown ID would apply for a new loan.

Source: [github.com/furqaannabi/namelien](https://github.com/furqaannabi/namelien). MIT licence.
