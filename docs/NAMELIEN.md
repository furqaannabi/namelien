# Namelien: working capital for agents, secured by their ENS names

ETHGlobal Agentic Markets, Dec 3–6, 2026 · Team: Furqaan, Chanchal, Apurva · `namelien.eth` · namelien.com

## TL;DR

**Namelien in one line:** we lend money to AI agents, and they pay us back automatically from what their customers pay them.

**How it works:**

1. An AI agent needs money, so it asks Namelien for a loan.
2. Our agent checks how much it has earned before and decides how much to lend.
3. The borrower's name (like `bob.namelien.eth`) tells its customers where to send payments. While the loan is open, that address is **ours**.
4. Customers pay, we keep our share, and pass the rest on to the borrower.
5. When the loan is paid off, the borrower gets control of its name back.

**Why it's interesting:** other agent lenders need a deposit. We use the agent's **name** as the guarantee instead.

**What we're entering:** Hedera's smart DeFi agent prize, the ENS prize, and Bloxchain if we have time.

**Who does what:**

- **Furqaan:** the money side (lending account, repayments)
- **Chanchal:** the AI that decides who gets loans, plus the demo video
- **Apurva:** the names, the dashboard and the diagrams

**The catch:** it only works if customers pay to the *name*, not straight to the borrower's wallet. We'll say that openly in the demo.

<div style="page-break-after: always"></div>

## The details

Namelien is a lender agent on Hedera. It lends HBAR or USDC to other agents and is repaid from what their customers pay them over x402. While a loan is open, the borrower's ENS name says "pay me here", and "here" is an account Namelien controls. When the loan is repaid, the borrower gets control of its name back.

**Pitch:** *"Most agents can earn but can't borrow. Namelien lends to an agent it has never met and gets paid back by that agent's own customers."*

**What's new:** agent lending already exists. [Floe Labs](https://floe-labs.gitbook.io/docs/guides/credit-for-agents) issues x402 credit lines secured by a deposit, and [Pagga](https://ethglobal.com/showcase/pagga-b0szs) (ETHGlobal Buenos Aires) auctions credit lines backed by future revenue. Neither uses the borrower's **name** as collateral. Lead every pitch with that, never with "the first agent lender".

## Prizes

Each project may enter three partner prizes. We enter **Hedera Smartest DeFi**, **ENS** and **ParticleCS Bloxchain** (only if its part ships on Dec 5). Add Hedera Most Profitable only if Hedera counts as one pick and an outside team borrows; ask in the ETHGlobal Discord. If we're picked as finalists, each of us gets 1,000 USDC plus 500 USDC travel credit.

| Prize | Pool (1st place) | Requirement | How Namelien meets it |
|---|---|---|---|
| Hedera Smartest DeFi | $7k ($4k) | An AI agent decides and executes at least one DeFi action on Hedera; README explains how it decides; demo of 5 minutes or less | The underwriting agent sets limits, lends, denies over-limit requests and collects repayments. For bonus points: it reads borrowers' income live from the mirror node, guardrails cap exposure and need human approval for big loans, a risk agent vetoes, every decision and its reasoning goes to HCS, it buys price data via x402, and it has an HCS-14 agent ID |
| ENS | $5k ($2k) | ENS must clearly improve identity or discovery; names registered and resolving on Sepolia or mainnet; a working live demo link, not just a video | Each borrower gets `<agent>.namelien.eth`. Its payment record (ENSIP-31) points to the repayment account, and ENSv2 Enhanced Access Control gives Namelien the right to edit that record until repayment. The borrower keeps control of its endpoint record (ENSIP-26). Credit limit and balance live in text records that the dashboard reads live |
| ParticleCS Bloxchain (if ahead) | $1.75k ($1k) | A governed Account on a supported network; a 2–4 minute demo with one allowed and one rejected action enforced on-chain; feedback form | A lending vault on Base Sepolia is a Bloxchain governed Account. The underwriting agent requests loans, the risk agent approves, only registered borrowers can receive funds, and big loans wait for human review |

## Architecture

One TypeScript service:

1. **Lending pool:** a Hedera account holding HBAR and USDC, with the loan book on HCS.
2. **Repayment:** customers pay the account named in the borrower's payment record. By default Namelien **sweeps**: it takes its share on a schedule and forwards the rest to the borrower. A splitter contract replaces the sweep only if Furqaan's Dec 3 test shows a contract can split HTS payments as they arrive. The repayment account is controlled by Namelien during a loan; say so in the README.
3. **Underwriting agent** (Agent Kit v4): reads the borrower's income from the mirror node, sets a limit as a multiple of recent income, and explains its reasoning. A risk agent vetoes, and policies enforce the caps.
4. **ENS module:** subnames, payment and endpoint records, and locking and releasing the payment record.
5. **Demo borrower and client:** a team-run agent with a paid x402 endpoint, and an x402 client that looks up the payee's payment record before paying.

**Loan economics for the README:** one loan end to end: principal, fee, the share taken from each payment, time to repay, and Namelien's costs (inference, data, HCS messages at $0.0008 each, Hedera fees).

## Build plan

Implementation update: Chanchal's underwriting, risk review, credit limits, exact human approvals, durable execution/repayment state and Hedera/HCS adapters are in [agents/](../agents/README.md), with an offline demo and automated tests. The live ENS/settlement evidence adapter, payment routing, repayment sweep and dashboard must still be connected by the team. The service uses a persistent local loan book with HCS audit events; it does not replay its operational loan book from HCS. [Recording checklist](UNDERWRITING_DEMO.md). Furqaan's money side (testnet account setup, pay-by-name routing, the borrower evidence adapter, ENS-aware buyer and repayment sweep; sweep chosen over a splitter) is in [MONEY.md](MONEY.md). Note for the ENS row: ENSIP-31 only names the preferred asset and chain, so the record that redirects payments, and must be locked, is the name's Hedera address record.

Everything in the Dec 3 and Dec 4 rows must work by the end of Dec 4.

| Day | Furqaan | Chanchal | Apurva |
|---|---|---|---|
| **Dec 3** | Hedera accounts and lending pool; test whether a contract can split HTS payments as they arrive, and choose splitter or sweep by evening; demo borrower with a paid x402 endpoint | Agent Kit v4 with the core and SaucerSwap plugins; policies; underwriting agent reading income from the mirror node; risk agent skeleton | Register `namelien.eth` on Sepolia; subname issuer; payment and endpoint records; ask in Discord whether Hedera counts as one pick; invite teams to borrow |
| **Dec 4** | Repayment working end to end; x402 client that looks up the payment record before paying; HCS loan book | Agents set limits, lend, deny over-limit requests and collect; human approval above a threshold; HCS decision log | Lock the payment record while a loan is open and release it at repayment; live dashboard; recruit an outside borrower |
| **Dec 5** | README: setup, architecture, loan economics | If ahead: Bloxchain vault (half a day), then parking idle capital on SaucerSwap. Then the demo video (4 minutes or less, plus a 2–4 minute Bloxchain cut if entered) | Live demo link for ENS; diagrams (architecture, money flow, how the agents decide); README sections on ENS, the dashboard and how the agents decide (from Chanchal's notes) |
| **Dec 6** | Submit before the deadline (confirm the time). No new features | | |

Cut: revenue-notary underwriting, tokenized loans, Uniswap and Tachi. If no outside team has borrowed by midday Dec 4, stop recruiting and polish the demo borrower, and say in the submission that it is team-run.

## Demo (4 minutes or less)

- 0:00 Cold open: *"This agent just lent money to an agent it had never met, and got paid back by that agent's own customers."*
- 0:15 The problem: agents can earn but have no way to borrow working capital.
- 0:35 A borrower applies. The underwriting agent reads its income from the mirror node, sets a limit and logs its reasoning to HCS. The loan lands on HashScan.
- 1:20 ENS: the borrower gets `theiragent.namelien.eth`, whose payment record points to Namelien. The borrower tries to change the record and fails, because Namelien holds it while the loan is open.
- 2:00 Customers pay the borrower over x402. The client looks up the name, the repayment share flows to Namelien, and the dashboard updates.
- 2:40 The risk agent denies an over-limit request, and a large loan waits for human approval. Both decisions land on HCS.
- 3:10 If built: the Bloxchain vault on Base Sepolia allows one loan and rejects one to an address that isn't allowed.
- 3:35 The loan is repaid, Namelien hands the name back, and the close shows the loan economics and links.

## Risks

- **The lock only works if customers pay by name.** A borrower could hand out its raw wallet address instead. Today almost no x402 client looks up a name before paying, so the demo works because we wrote the client. Present it as how lending works once agents pay by name, and have the risk agent cut a borrower's limit if its income stops flowing through the name.
- **ENS payment records are a draft standard** with no wallet support yet. Check on day one how they store a Hedera account (its EVM address should work).
- **No outside borrowers.** Our prizes don't need them, but never count the demo borrower's interest as outside revenue.
- **Lending optics.** Keep amounts tiny and call it a working-capital demo.
- **Bloxchain is beta and not on Hedera.** Use it on Base Sepolia only, and pin the SDK and contract versions to the same release.
- **Hedera USDC token IDs are unverified.** Check on day one.
