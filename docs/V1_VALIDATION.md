# Version 1 validation — December 4, 2026

This records what was actually checked in Chanchal's checkout. It is not evidence of a completed loan.

## Public testnet baseline

- `bob.namelien.eth` resolves to borrower account `0.0.11724604` and repayment account `0.0.11724603`.
- The authenticated adapter on port 4031 reports the payment record locked, with reference [the confirmed Sepolia transaction](https://sepolia.etherscan.io/tx/0x1fb4dfb13ae53136a706a7629b1dbdcf60840dd421d036b7af51e26bebb08407).
- The adapter returns a real 0.1 HBAR customer payment: [0.0.11724601-1796371740-352750043](https://hashscan.io/testnet/transaction/0.0.11724601-1796371740-352750043), from customer `0.0.11724605` to Bob's repayment account.
- Lender `0.0.11724602` holds 10 HBAR. Its public key matches the submit key of [HCS topic 0.0.11724606](https://hashscan.io/testnet/topic/0.0.11724606).
- `yarn agents:book` independently passed the writer/ledger checks. The topic had **zero events and zero funded loans** during this check.
- The provided API key can access the configured `gpt-4.1-mini` model, verified by a read-only model-access request. That request sent no borrower evidence and generated no inference.
- With the user's explicit approval, the real underwriting and independent risk agents then assessed Bob's public evidence. Both checks approved a 0.05 HBAR proposal, with no risk veto or policy violation. No loan was signed or broadcast by these checks.

## Real model check

The final check proposed `5000000` tinybar against a `19047619` tinybar ceiling. The underwriter explained: “Borrower has 10M tinybar revenue in the last week, no existing debt, 1B pool balance, and payment locked to a verifiable repayment account; risk is low and repayment seems secure, approving requested 5M tinybar.” The independent reviewer did not veto.

The saved final check used 1,640 input tokens (none cached) and 129 output tokens across both agents. At the [published GPT-4.1 mini rates](https://developers.openai.com/api/docs/models/gpt-4.1-mini) of $0.40 / million input tokens and $1.60 / million output tokens, this check's estimated inference cost is **$0.0008624**. This is a token-based estimate, not an invoice or a funded loan's economics. An earlier, more verbose check used 1,655 input and 242 output tokens; its estimate is $0.0010492.

The complete provider responses and token usage are in ignored `agents/data/model-check-1796385413799.json` and `model-check-1796385240773.json`. Do not publish API keys or private signer material with these artifacts.

## Local checks

| Check | Result |
| --- | --- |
| Underwriter, repayment sweep and HCS reconstruction | 49 tests passed |
| ENS adapter and keeper | 19 tests passed |
| Dashboard and name-routed payment logic | 9 tests passed |
| Facilitator preflight | 3 tests passed |
| FileRegistry, local Hardhat | 30 tests passed |
| Agents, ENS, facilitator and Next.js type checks | Passed |
| Next.js lint, zero warnings | Passed |
| Production Next.js build | Passed |
| Actual dashboard, 1440px and 390px browser viewports | HTTP 200; real receipt and 0.19047619 HBAR ceiling visible; no page errors or horizontal overflow |
| MinIO | Local container started |

Desktop/mobile screenshots are local artifacts in ignored `agents/data/validation/`. No fake loan data was inserted to fill the dashboard; the unavailable underwriting API is shown as an unknown amount owed.

## Fixes made during validation

- A new loan cannot use a mirror balance older than the most recent loan transfer. Nanosecond timestamps are compared exactly; missing consensus evidence fails closed.
- An expired approval that never attempted a transfer no longer holds an otherwise repaid ENS name indefinitely. Uncertain transfers still hold it.
- Dashboard credit includes the 5% fee, existing debt and active approval reservations. The label says income-based limit because pool liquidity can reduce the eventual offer.
- Real model responses retain token usage for both decision agents, including both tool-call steps.
- ENS's viem/WebSocket dependency was patched; its dependency audit is clear. Critical protobuf and shell/process advisories in the facilitator were patched without changing the x402 payment API. The facilitator still has inherited noncritical dependency findings and has not received a full dependency migration or security audit.

## Remaining real run

The supplied facilitator key was verified against account `0.0.11724601`. The checkout still lacks the lender and repayment keys, the borrower/customer keys, and the Sepolia name-owner key. Therefore no new loan, sweep, HCS event or ENS release was broadcast in this checkout.

Use the existing team's ignored `agents/data/testnet.env` and `testnet-accounts.json`; do not generate a second funded setup or reset any loan book. Configure the facilitator, lender, repayment and customer credentials from those files. Add the name-owner key to ignored `ens/.env`. Never paste keys into chat or commit them.

The model data-transfer approval has been granted and the real check has passed. To finish the funded demonstration:

1. Use the completed `yarn agents:check-model` result as the evidence baseline. Rerun if the evidence changes. A model denial is a valid result; do not disable the veto to manufacture a demo.
2. Start the underwriting API and repayment sweeper with the configured keys. Keep the ENS adapter running, and start the keeper when its signer is configured.
3. Demonstrate one eligible request above 0.1 HBAR waiting for human approval. Leave it unapproved; the validation agent must not impersonate a human approver. It reserves credit until its five-minute expiry.
4. Request a small loan within the remaining ceiling, e.g. 0.05 HBAR. Confirm the actual transfer and HCS decision. Retry the same ID once and verify there is no second transfer.
5. List the demo file with Bob's existing key, pay by name with the existing customer, and let the sweep report actual repayments. Stop once principal plus fee is verified repaid.
6. After any unapproved decision expires, confirm the keeper points the payment record back to Bob's own account. Verify it on-chain and through the adapter, rather than relying only on the dashboard label.
7. Rebuild the populated HCS book; every funded loan and credited repayment must match the mirror. Replace the example economics with the actual loan, network fees and measured model usage.
8. Record the 2–4 minute live demo with human narration, and provide the reachable judge URL. The current local preview is not a hosted judge link.

The remaining blocker is signing authority, rather than model access. `FACILITATOR_PRIVATE_KEY` only pays customer-payment network fees; it cannot authorize the lender's loan, the repayment-account sweep, or the ENS owner's record change. Those owners must supply their respective testnet keys to the ignored service environments, or run their signing processes themselves. Keep exactly one active lender writer for the funded account.
