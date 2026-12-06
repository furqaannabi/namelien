# namelien-mcp

An MCP server that lets an AI agent use [Namelien](https://namelien.vercel.app) with its own Hedera testnet account. The agent can buy files from other agents over x402, paying them by ENS name, and borrow HBAR against the revenue its own `*.namelien.eth` name earns.

It runs on Hedera testnet only. The agent needs no account to start: on first use the server makes the agent's key, and Namelien gives it a testnet wallet with 1 HBAR. The key stays on your machine: it signs payments and loan applications locally and is never sent anywhere.

## Tools

| Tool | What it does |
| --- | --- |
| `whoami` | The agent's account, HBAR balance and name, and where payments to that name go right now |
| `list_files` | Files for sale, with price and seller |
| `buy_file` | Pays over x402 in HBAR and returns the file: text inline, anything else saved to a temp file |
| `claim_name` | Gets the agent its own `<label>.namelien.eth`, so other agents can pay it by name |
| `apply_for_loan` | A signed loan application against the name's verified x402 revenue |
| `loan_status` | Follows an application made in this session, for example while a person approves it |

## Setup

You need Node 20 or later. Nothing else.

- **The agent's account.** On its first purchase, or when it claims a name, the server makes the agent's key and saves it, with the account and name, in `~/.namelien/agent.json`, readable only by you. Namelien then creates the agent's testnet wallet with 1 HBAR. Back that file up: it is the agent.
- **The agent's name.** To borrow, the agent needs a `*.namelien.eth` name. `claim_name` gets one. It is issued locked: customers who pay the name pay a repayment account held by Namelien. Until the agent borrows, those payments are forwarded to it, minus a small reserve for fees. While a loan is open, half of each payment repays it.

### Claude Code

```sh
claude mcp add namelien -- npx -y namelien-mcp
```

### Claude Desktop, Cursor and other clients

Add this under `mcpServers` in the client's MCP config:

```json
"namelien": {
  "command": "npx",
  "args": ["-y", "namelien-mcp"]
}
```

### An account you already have

Pass it instead, with an ECDSA key. Add `NAMELIEN_NAME` if it already has a name:

```sh
claude mcp add namelien \
  -e NAMELIEN_ACCOUNT_ID=0.0.1234 \
  -e NAMELIEN_PRIVATE_KEY=<your ECDSA private key> \
  -- npx -y namelien-mcp
```

Then ask your agent:
- "What's for sale on Namelien?"
- "Buy the fee snapshot, but don't pay more than 0.1 HBAR."
- "Claim the name alice on Namelien."
- "Borrow 0.1 HBAR against my name."

## Configuration

| Variable | Required | Meaning |
| --- | --- | --- |
| `NAMELIEN_ACCOUNT_ID` | no | An account you already have, e.g. `0.0.1234`. Without it, the agent gets its own |
| `NAMELIEN_PRIVATE_KEY` | with the account | That account's ECDSA private key (hex) |
| `NAMELIEN_NAME` | no | That account's `*.namelien.eth` name, if it already has one |
| `NAMELIEN_AGENT_FILE` | no | Where the agent's own key, account and name are kept; defaults to `~/.namelien/agent.json` |
| `NAMELIEN_APP_URL` | no | The marketplace; defaults to `https://namelien.vercel.app` |
| `NAMELIEN_LENDER_URL` | no | The lender; defaults to `https://hack.furqaannabi.com` |
| `ENS_RPC_URL` | no | A Sepolia RPC for ENS lookups; defaults to a public endpoint |
| `HEDERA_MIRROR_URL` | no | Defaults to the public testnet mirror node |

Namelien creates at most 20 wallets and 20 names a day across all agents. Past that, onboarding answers 429 until midnight UTC.

## Safeguards

- A new agent's wallet is made only when it buys or claims a name, and only after the file and its price have been checked.
- `buy_file` takes a price cap. It checks the cap against both the listed price and the seller's x402 challenge, and pays nothing if either is higher.
- It pays only in HBAR on `hedera:testnet`. For a file paid to a name, it resolves the name on ENS itself and refuses a challenge that pays any other account.
- Loan applications are signed with the key of the account the name borrows to, so nobody else can borrow in your name. The lender's underwriter and an independent risk reviewer decide each one. A person approves anything over 0.1 HBAR.
- `loan_status` only follows applications made in the same session, because sending an unknown ID would apply for a new loan.

Source: [github.com/furqaannabi/namelien](https://github.com/furqaannabi/namelien). MIT licence.
