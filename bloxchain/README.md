# Bloxchain vault prototype — deferred

**Not deployed. Not part of the current submission. Do not fund or run the write commands.**

The proposed BasicFactory → BasicAccount attached-payment flow is incompatible with the published contracts. The pinned `@bloxchain/contracts@2.0.0` file `account/BasicAccount.sol` explicitly:

- Reverts `_requestTransactionWithPayment` with `NotSupported`.
- Requires empty payment details for meta request-and-approve.
- Rejects adding recipients under `ATTACHED_PAYMENT_RECIPIENT_SELECTOR`.

Verified Dec 5 on a local Hardhat fork of Base Sepolia using SDK 2.0.2 and contracts 2.0.0: mint and initial funding succeeded **in simulation only**, but the recipient allowlist batch mined with outer success and inner `FAILED / NotSupported`. The SDK's inner-status assertion caught it. No public-chain transaction was sent; there is no live vault, payout or rejected-action BaseScan evidence.

The official factory, template and EngineBlox do have bytecode on public Base Sepolia. Generated owner, broadcaster, agent and reviewer wallets had zero public test ETH when checked. Keys remain in ignored `.env`; simulated receipts remain in ignored `data/local/`.

## Preserved work

This branch contains wallet setup, public status reads, mint/funding prototypes, a read-before-write provisioner, payout requests, EIP-712 approval, expected-revert handling and policy checks. The payout path and custom role grants **have not passed end-to-end testing**. A different compatible Account design is needed before resuming; changing role grants cannot enable BasicAccount's disabled payment overrides.

Plain native transfers are not a substitute for a recipient allowlist. On a compatible Account, attached-payment allowlisting still does not constrain every possible native-transfer shape. The prototype reviewer rejects nonzero execution value and unexpected recipients, but that is a script check, not a blanket on-chain recipient restriction. The 0.001 ETH cap is also a script limit.

The generated Bob address is a separate demo address, not resolved from `bob.namelien.eth`. These CLI roles are not connected to the live Hedera model decisions or loan book. They hold separate test keys; no bridge or ETH repayment flow is implemented.

## Safe local checks

Use the Node version from `../.nvmrc`:

```sh
cd bloxchain
npm ci
npm run check-types
npm test
# Optional: npm run setup (creates .env exclusively, never overwrites existing keys)
npm run status
```

Three policy tests and type checking passed. Local chain operations were isolated from public state; their explorer-shaped URLs are **not** public evidence. Mint recovery uses a saved hash. After any ambiguous transaction, inspect its receipt and on-chain record before retrying; do not rerun requests blindly.

## References

- [BasicAccount source](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/contracts/account/BasicAccount.sol)
- [Reference provisioner](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/scripts/sanity-sdk/provision-account.ts)
- [Prize requirements and feedback form](https://ethglobal.com/events/agenticmarkets/prizes/particlecs)

`src/provision.ts` adapts the upstream reference under [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/). Other Namelien code follows the repository license. No feedback form or video has been submitted for this prototype.
