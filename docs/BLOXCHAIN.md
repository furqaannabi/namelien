# Bloxchain vault: guide for Chanchal

**Deferred from the current submission (Dec 5).** This is the original plan, preserved for context. The official BasicAccount disables the attached-payment path described below; a local fork confirmed `NotSupported`. Do not fund or deploy from these instructions. See the [verified blocker and parked prototype](BLOXCHAIN_STATUS.md). We are proceeding with Hedera and ENS.

This is our third partner prize, **ParticleCS Bloxchain** ($1.75k pool, $1k for first). It has to be finished today, Dec 5, because Dec 6 is for submitting only. Give it until this evening. If the allowed payout below isn't on BaseScan by then, stop and tell the team, and we'll submit with Hedera and ENS only.

Everything marked *verified* was checked on Dec 5 against `@bloxchain/sdk` 2.0.2, the contract source in `@bloxchain/contracts` 2.0.0, Bloxchain's own tests, and Base Sepolia itself.

## What the prize needs

From [docs/NAMELIEN.md](NAMELIEN.md#prizes). ETHGlobal's prize page blocks automated reads, so check the exact wording there:

- A governed Account on a supported network. We use **Base Sepolia** (chain 84532), which is officially supported.
- A **2–4 minute video** showing **one allowed and one rejected action, enforced on-chain**.
- Bloxchain's **feedback form**, filled in by one of us.

## What we build

Namelien's lending vault on Base Sepolia: a Bloxchain account holding a little test ETH, run by the same two agents that run our Hedera loans.

| Key | Role in the vault | What it can do |
| --- | --- | --- |
| Underwriting agent | `LOAN_AGENT` (new role) | Only *request* a payout |
| Risk reviewer | `RISK_APPROVER` (new role) | Only *approve* a requested payout, by signing |
| Broadcaster | built-in `BROADCASTER_ROLE` | Submit the signed approval and pay gas; it can't approve on its own |
| Owner, recovery | built-in | Set up the account; never used by the agents |

**Policy:** payouts may only go to registered borrowers. The vault keeps an allowlist of their addresses.

**The demo:**
1. **Allowed:** the agent requests 0.001 ETH for Bob. The risk reviewer signs, the broadcaster submits, and Bob receives it.
2. **Rejected:** the agent requests 0.001 ETH for a stranger. The contract reverts with `TargetNotWhitelisted`.

This mirrors the Hedera side: one agent proposes, another must agree, and code (here, the contract) enforces the limits rather than a prompt.

## Facts that decide the design (verified)

- **Packages:** `npm install @bloxchain/sdk@2.0.2 @bloxchain/contracts@2.0.0 viem` (the SDK wants viem ^2.49.4). The SDK is ESM-only and needs Node 18.20.5 or later; our Node 22 is fine. Pin exact versions, because the SDK and the deployed bytecode must match.
- **Contracts are live on Base Sepolia:**
  - BasicFactory: `0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8`
  - BasicAccount template: `0xcD82b509a099B69e612eBC8c20bBe9f900b17402`
  - EngineBlox: `0x3500b5A7B73d691b32Cec7BB7346DC16E78808a3`

  In code, don't hard-code them: `getOfficialBasicMint(resolveOfficialNetwork(file, 84532))` returns the factory and template, where `file` is `@bloxchain/contracts/official-deployed-addresses.json`.
- **Creating the account:** call `new BasicFactory(publicClient, walletClient, factory, baseSepolia, basicFactorySendGasLimit(network)).cloneBlox({ initialOwner, broadcaster, recovery, timeLockPeriodSec }, { from: owner })`, then `cloneAddressFromReceipt(receipt)`.
  - The owner must send this transaction itself, from a plain wallet (an EOA, not a Safe or a smart account).
  - It uses about 16.7M gas.
  - The time lock must be 1 to 90 days. Use `86400n`; the demo never waits for it (see approval below).
- **Plain ETH transfers can't be allowlisted.** A native transfer may go to any address, and adding one to an allowlist reverts with `NotSupported`. Payouts to borrowers must be **attached payments** instead.
- **The payout request.** This shape comes from Bloxchain's own test, [`PaymentRecipientWhitelist.t.sol`](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/test/foundry/unit/PaymentRecipientWhitelist.t.sol):
  ```ts
  guardController.executeWithPayment(
    vault, 0n, EngineBlox.NATIVE_TRANSFER_SELECTOR, "0x", 100_000n, keccak256(toBytes("NATIVE_TRANSFER")),
    { recipient: borrower, nativeTokenAmount: parseEther("0.001"), erc20TokenAddress: zeroAddress, erc20TokenAmount: 0n },
    { from: agent },
  )
  ```
  The selectors come from the SDK: `EngineBlox.NATIVE_TRANSFER_SELECTOR` (`0xd8cb519d`) and `EngineBlox.ATTACHED_PAYMENT_RECIPIENT_SELECTOR` (`0x07c5f46d`). The handlers are `GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_PAYMENT_SELECTOR` and `.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR`. Below, they appear by their short names. If the request is refused because the target is the vault itself, use the borrower as the target: it's a zero-value native transfer, and the recipient check doesn't depend on it.
- **The allowlist:** run `GuardConfigActionType.ADD_TARGET_TO_WHITELIST` for each borrower under `ATTACHED_PAYMENT_RECIPIENT_SELECTOR`. This is a guard-config batch: the owner signs it and the broadcaster sends `guardConfigBatchRequestAndApprove`. The recipient is checked when the request is made and again when it executes. Anyone not listed fails with `TargetNotWhitelisted(recipient, ATTACHED_PAYMENT_RECIPIENT_SELECTOR)`.
- **No role can pay out by default.** Not even the owner may call `executeWithPayment`. Being on the allowlist is not permission: a missing grant fails with `NoPermission`.
- **Approval skips the time lock.** A signed approval executes straight away. The contract says so on purpose: "The releaseTime (timelock) is intentionally NOT enforced on this path".
  1. The risk reviewer builds the approval with `createMetaTxParams(vault, APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, TxAction.SIGN_META_APPROVE, …)` and then `generateUnsignedMetaTransactionForExisting(txId, params)`.
  2. It signs that with `signMetaTransactionWithWallet` (or `MetaTransactionSigner.signMetaTransaction`). This is an EIP-712 signature; `signMessage` produces the wrong one.
  3. The broadcaster sends `approveTimeLockExecutionWithMetaTx(signed)`.
- **Mined is not the same as succeeded.** Check the inner status with `waitForTransactionAndAssertInner`.

## Steps

Put the code in a new `bloxchain/` folder with its own `package.json`, like `agents/` and `mcp/`. Keys go in `bloxchain/.env`; the root `.gitignore` already ignores `.env`, so never commit them.

1. **Keys and gas:**
   - Generate four throwaway wallets (owner, broadcaster, agent, risk reviewer) with viem's `generatePrivateKey()`, plus a recovery address.
   - Get about 0.05 Base Sepolia ETH from a faucet (Coinbase Developer Platform's works). Split it: owner about 0.02 for the mint, broadcaster 0.01, agent 0.01.
   - After step 2, send the vault 0.005 to pay out.
2. **Create the account:** a `create-vault.ts` script using `cloneBlox` as above. Print the vault's address and BaseScan link.
3. **Allowlist and roles:** start from Bloxchain's reference provisioner, [`provision-account.ts`](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/scripts/sanity-sdk/provision-account.ts). It already does the guard batch and the role batch, reads everything back first, and has a `--dry-run`.
   - Change its allowlist to Bob's address under `ATTACHED_PAYMENT_RECIPIENT_SELECTOR`.
   - Change its grants to the set below, using `RoleConfigActionType.CREATE_ROLE`, `ADD_WALLET` and `ADD_FUNCTION_TO_ROLE`.
   - Each action must be granted on the **execution** selector (`NATIVE_TRANSFER_SELECTOR`) *and* on the **handler** that submits it. A grant on a handler selector lists that handler as its own `handlerForSelectors`.

   | Role | Action | On the handler (self-reference) | On `NATIVE_TRANSFER_SELECTOR`, through that handler |
   | --- | --- | --- | --- |
   | `LOAN_AGENT` | `EXECUTE_TIME_DELAY_REQUEST` | `EXECUTE_WITH_PAYMENT_SELECTOR` | yes |
   | `RISK_APPROVER` | `SIGN_META_APPROVE` | `APPROVE_TIMELOCK_EXECUTION_META_SELECTOR` | yes |
   | `BROADCASTER_ROLE` | `EXECUTE_META_APPROVE` | probably granted by default; check with the dry run | yes |

   Confirm the grants with the dry run before sending anything. They are the one part not proven on-chain yet. If the role grants fight you, there's a simpler fallback: let the **owner** key act as the risk reviewer. The owner already holds `SIGN_META_APPROVE` on the approval handler by default, so only `LOAN_AGENT` needs new grants.
4. **`request-loan.ts <address> <ETH>`:** the agent calls `executeWithPayment` and prints the `txId`.
5. **`approve-loan.ts <txId>`:** the risk reviewer signs, and the broadcaster submits. Print Bob's balance before and after, and the BaseScan link.
6. **The rejected case:** run `request-loan.ts` with a stranger's address.
   - The SDK and viem estimate gas first, so they throw before sending anything.
   - To get a *mined* revert to show on BaseScan, send it with an explicit gas limit, such as 300000.
7. **README:** add a short "Bloxchain vault" section. Include the vault's address, the two BaseScan links, and how to run steps 2 to 6.

**Optional, if there's time:** build the allowlist from ENS. Resolve `bob.namelien.eth`'s ETH address on Sepolia, which ties the vault to our names. If the name has no ETH address record, use a demo address and say so.

## The 2–4 minute video

- **0:00** What the vault is: one agent requests, another approves, and the contract holds the borrower allowlist. Show the vault on BaseScan.
- **0:40 Allowed:** request 0.001 ETH for Bob (pending), the risk reviewer signs, and it's executed. Show Bob's balance going up and the BaseScan link.
- **1:50 Rejected:** request 0.001 ETH for a stranger. It fails with `TargetNotWhitelisted`; show the reverted transaction on BaseScan.
- **2:40** Why it matters: neither agent can move money alone, and the borrower rule is enforced by the contract, not by a prompt.

Then fill in Bloxchain's feedback form; the link is on the prize page.

## If something fails

Bloxchain's guides explain most reverts:
- [Five things the revert will teach you](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/docs/five-things-the-revert-will-teach-you.md): allowlist vs permission, the self-handler rule, signed approval vs time lock.
- [GuardController guide](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/docs/guard-controller.md), its *Troubleshooting* section: `HandlerForSelectorMismatch`, "OWNER cannot call `executeWithPayment`".

The SDK's `explainError(error)` turns a revert into its name.

Developer docs: https://docs.bloxchain.app/developers/developers
