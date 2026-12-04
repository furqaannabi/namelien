# Chanchal's recording and integration checklist

Target 3:40, own human narration, 720p or better. ETHGlobal requires 2-4 minutes; do not use AI voiceover or speed footage up to fit. The live ENS demo must remain reachable for judging. Do not present `agents/scripts/demo.ts` output as real model reasoning, testnet settlement or outside revenue.

| Time | Show | Narration cue |
| --- | --- | --- |
| 0:00-0:20 | Namelien dashboard and a named borrower | Agents can earn but need working capital. Namelien lends against revenue routed through an ENS payment record. Identify the borrower as team-run if applicable. |
| 0:20-1:05 | Real x402 receipts, mirror evidence, underwriting reason, risk review, HCS event | The underwriter considers verified customer revenue, existing debt and pool liquidity. A separate reviewer can veto; hard limits cannot be waived by either model. |
| 1:05-1:35 | ENS record, confirmed lock, failed borrower edit | While this loan is open, Namelien controls the payment record. The agent endpoint remains under the borrower's control. Show actual permission enforcement. |
| 1:35-2:05 | Successful loan on HashScan, customer x402 payment, sweep | The loan actually settles. The buyer checks the name's payment destination. Furqaan's sweep keeps the repayment share and forwards the remainder. |
| 2:05-2:45 | Over-limit denial and pending large loan | Excessive requests are blocked. A large eligible request cannot transfer until a human approves the exact decision. Show one approval and its execution if time permits. |
| 2:45-3:20 | Confirmed sweep transaction, repaid status, HCS reference, ENS unlock | Repayment is verified against the real transfer. Principal plus fee clears, then the ENS module releases payment control. |
| 3:20-3:40 | One loan's actual economics and repo/live links | State principal, fee, repaid amount and measured model/network costs. Explain the limitation: customers can bypass the name, so this is lending against name-routed revenue. |

Before recording:

- Furqaan: dedicated lender funded; private x402 endpoint and ENS-aware client working; sweep callback connected; real settlement receipts available. Keep facilitator credentials out of the lending service and Next.js.
- Apurva: ENSv2 lock and record changes deployed; authenticated borrower adapter returns fresh observations; correct Hedera account IDs; dashboard proxies underwriting reads without exposing tokens; release waits for `repaid` and audited repayment.
- Chanchal: set `agents/.env`, run tests, make one real small loan, one rejection and one pending approval; confirm HCS/HashScan links and recovery state. Record actual behavior with your voice.
- All: README distinguishes the starter from new work. Disclose simulated history/team-run borrowers. Check the event dashboard's track and partner selections. Submit before December 6, 2026, 10:30 p.m. IST (12 noon EST), with time left for upload.

Official references: [submission/video rules](https://ethglobal.com/events/agenticmarkets/info/details), [deadline](https://ethglobal.com/events/agenticmarkets/info/start), [Hedera and ENS requirements](https://ethglobal.com/events/agenticmarkets/prizes).
