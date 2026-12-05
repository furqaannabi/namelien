# Bloxchain: deferred from this submission

The current submission focuses on Hedera and ENS. The unfinished [vault prototype is parked on its own branch](https://github.com/furqaannabi/namelien/tree/chanchal/bloxchain-vault-prototype/bloxchain).

On Dec 5, the proposed attached-payment flow was checked with SDK 2.0.2 and contracts 2.0.0. The official BasicAccount explicitly disables attached-payment requests and additions to the attached-payment recipient allowlist. A local Hardhat fork of Base Sepolia confirmed the allowlist configuration transaction's inner result was `FAILED / NotSupported`, despite an outer successful receipt.

No public-chain vault transaction was sent. There is no allowed payout or rejected-action BaseScan evidence, video, or feedback-form submission. Local simulation hashes are not submission evidence. Changing role grants cannot enable these disabled account methods; resuming requires a compatible Account design and new validation.

Source: [`BasicAccount.sol`](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/contracts/account/BasicAccount.sol), specifically `_requestTransactionWithPayment`, `_requestAndApproveTransaction`, and `_addTargetToWhitelist` in the pinned npm package. Generated keys and local simulation records remain ignored.
