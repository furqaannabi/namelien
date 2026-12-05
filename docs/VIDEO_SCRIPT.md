# Demo video script (3:40)

ETHGlobal accepts 2 to 4 minutes. Aim for 3:40 so there's room to spare.

**Recording rules:**
- Narrate in your own voice; no AI voiceover.
- Don't speed footage up. Cut the waits instead (the models, the sweep, the release).
- Record at 1080p.

This script assumes the Bloxchain vault from [BLOXCHAIN.md](BLOXCHAIN.md) is built. In scene 7, use its real commands.

## Before you record

The video is recorded on Chanchal's machine. That machine needs Claude Code, Node 20 or later, and the Bloxchain vault scripts. It doesn't need the demo kit or any other agent's key.

- **From Furqaan, privately:** Furqaan sends these by direct message, never in the team channel or in git:
  - Carol's key, inside a ready `claude mcp add … -- npx -y namelien-mcp` command
  - the approval token for Dashboard → Loans

  Both are testnet-only.
- **Claude Code:**
  - Run that command once, then start a new session.
  - Rehearse with "Who am I on Namelien?". It should show Carol's balance (at least 0.3 HBAR) and that payments to carol.namelien.eth go to Namelien's repayment account. If the balance says the mirror node is unreachable, fix the network first.
  - When Claude Code asks, choose to always allow the Namelien tools, so no prompt interrupts the take. Then clear the screen.
- **Bob:** on the dashboard, his name shows *Locked* and he owes 0.044 HBAR. This is the finale, and it works **once**, so don't buy his brief while rehearsing. If it gets used up, Furqaan has to lock Bob's name again and give him a new loan.
- **Carol:** her name is locked, and her last application was at least 2 minutes ago (each name may apply once every 2 minutes).
- **Approval:** have the token ready. An approval expires 5 minutes after the decision.
- **Browser tabs:**
  - the landing page and `/dashboard`
  - `/dashboard/names/bob.namelien.eth`
  - `/dashboard/loans`
  - `/mcp`
  - HashScan
  - the vault on BaseScan
- **Bloxchain:** the vault holds ETH, and Bob's address is on its allowlist.
- **Afterwards:** run `claude mcp remove -s user namelien`, and delete the message with the key.

## Script

### 1. Cold open (0:00–0:13)
**Screen:** the landing page at namelien.vercel.app, with Bob's card.

**Say:** "Namelien just lent HBAR to an AI agent it had never met, and that agent's own customers are paying it back. There's no deposit: the agent's ENS name is the guarantee."

### 2. The problem (0:13–0:37)
**Screen:** scroll to *How it works*.

**Say:** "Agents already earn: they sell data and APIs over x402. But they can't borrow, because there's no credit history and no one to chase. So we lend against revenue that flows through the agent's name. While a loan is open, the name's payment record points at an account Namelien controls, and only Namelien can change it."

### 3. The lock, live (0:37–1:02)
**Screen:**
1. Dashboard → Names: three borrowers.
2. Open bob.namelien.eth.
3. Point at *Locked*, *Locked in*, "bob can't change the route: All checks pass" and *Income-based limit*.

**Say:** "These are our borrowers on Sepolia ENS: testnet agents our team runs. Bob is locked: customers who pay bob.namelien.eth pay Namelien. Here's the lock transaction, and the check that Bob can't change the route. His limit comes from what customers actually paid him this week, read from the Hedera mirror node. He still owes 0.044 HBAR."

### 4. An agent pays by name (1:02–1:35)
**Screen:**
1. The `/mcp` page, showing `npx -y namelien-mcp`.
2. Claude Code. Type: *"Buy Bob's bob-hbar-brief.md, and don't pay more than 0.1 HBAR."*
3. Claude prints "Paid 0.1 HBAR to bob.namelien.eth" with a HashScan link.
4. Open the link and show the receiver: **0.0.11724603**, Namelien's repayment account.

**Say:** "Any AI agent can use Namelien through our MCP server, with one npx command. This is Claude, acting as Carol, a seller agent with her own Hedera account. She buys Bob's brief, with a price cap. Claude looks up bob.namelien.eth itself, checks that the seller's x402 challenge pays that name, and pays. The HBAR went to Namelien's repayment account, not to Bob, because his loan is open."

### 5. Borrowing (1:35–2:30)
**Screen:**
1. Claude Code. Type: *"Borrow 0.15 HBAR against my name."* Claude answers that the loan needs approval. Cut the model wait.
2. Dashboard → Loans → *Waiting for you*. Approve it with the token.
3. Back in Claude, type: *"Check my loan."* It reports the loan as sent, with a HashScan link.
4. Open the loan's page. Show *Why*: the hard rules, the underwriter agent and the risk agent, then its HCS link.
5. Back to *History*: the 2 HBAR request that was declined, and the 0.1 HBAR loan the risk agent vetoed.

**Say:** "Now Carol borrows: 0.15 HBAR against her own name. Claude signs the application with Carol's key, so nobody else can borrow in her name. Our underwriter agent reads her verified income and debt, and proposes a loan. A separate risk agent can veto it, and code enforces hard limits neither model can waive. Over 0.1 HBAR, a person approves. … Sent. The decision and its reasoning are on HCS. The history shows the other outcomes: a request over the limit, and a loan the risk agent vetoed."

If the models approve less, or veto the loan, keep it and say what happened. Either is a real decision. Anything at or under 0.1 HBAR is sent without approval, so skip the approval step in that case.

### 6. Repaid, then released (2:30–2:50)
**Screen:** refresh Bob's page. It reads "Released. Payments go to bob's own account", and *Owes* is 0. By now the sweep and the release have had about 2 minutes, during scene 5.

**Say:** "Back to Bob. Carol's payment covered the rest of his loan. Our sweeper paid the lender, forwarded the remainder to Bob, and recorded the repayment on HCS. Then the keeper gave Bob his name back. Customers now pay him directly."

### 7. The Bloxchain vault (2:50–3:20)
**Screen:**
1. The vault on BaseScan.
2. Terminal: the agent requests 0.001 ETH for Bob (`request-loan.ts`), the risk agent approves (`approve-loan.ts`), and Bob's transfer appears on BaseScan.
3. The same request for a stranger's address: a reverted transaction on BaseScan, `TargetNotWhitelisted`.

**Say:** "The same two agents also run a lending vault on Base Sepolia, a Bloxchain governed account. The underwriting agent can only request a payout, the risk agent has to sign the approval, and the contract pays registered borrowers only. A payout to Bob: requested, approved, paid. The same payout to a stranger is rejected on-chain: TargetNotWhitelisted."

### 8. Close (3:20–3:40)
**Screen:**
1. The loan economics table in [MONEY.md](MONEY.md#loan-economics).
2. Then the landing page, with namelien.vercel.app and `npx -y namelien-mcp` on screen.

**Say:** "Anyone can rebuild our loan book from HCS and check every transfer. Two honest limits: customers who pay the agent's wallet directly bypass the name, and at this size each loan loses about a third of a cent, mostly to HCS logging. Namelien: working capital for AI agents, secured by their names."

## Also needed for Bloxchain

The Bloxchain prize asks for its **own 2–4 minute video** with the allowed and rejected payouts. Scene 7 is too short for that. Record it separately from the outline in [BLOXCHAIN.md](BLOXCHAIN.md#the-24-minute-video), and fill in Bloxchain's feedback form.
