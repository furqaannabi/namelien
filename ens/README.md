# Namelien ENS module

This is Apurva's part of Namelien. It issues borrower subnames under `namelien.eth` on **ENSv2 (Beta) on Sepolia**, and keeps each borrower's payment route locked to Namelien while a loan is open. It uses npm with its own lockfile, like `agents/`.

```sh
npm --prefix ens ci
npm --prefix ens test
npm --prefix ens run show            # namelien.eth status (read-only, no key)
npm --prefix ens run show -- bob     # one borrower's records and lock state
```

To write on-chain, copy `.env.example` to `ens/.env` and add the private key of the wallet that owns `namelien.eth`. Then:

```sh
npm --prefix ens run setup-subregistry   # one-time
npm --prefix ens run issue -- --label bob --borrower 0x<borrower EVM address> \
  --hedera-account 0.0.<borrower> --repayment-account 0.0.<repayment> \
  --endpoint-web https://... --agent-context "..."
```

## What a borrower name contains

| Record | Value | Who can edit it |
| --- | --- | --- |
| Address record, coin type `2147483944` (ENSIP-11, Hedera testnet chain 296) | Repayment account as a Hedera long-zero EVM address | Namelien only (the lock) |
| `payment-preference` data record (ENSIP-31) | `0x0001000002012800`: native HBAR on chain 296 | Namelien only (the lock) |
| `eth.namelien.hedera-account` | Borrower's own account, which receives loans | Namelien only |
| `eth.namelien.loan-status`, `credit-limit-tinybar`, `outstanding-tinybar` | Loan state for the dashboard | Namelien only |
| `agent-context`, `agent-endpoint[mcp\|a2a\|web]` (ENSIP-26) | Borrower's agent endpoints | Borrower |

**Why each borrower has its own resolver:** ENSv2 Permissioned Resolver roles are scoped by record key or coin type, not by name. With a shared resolver, letting one borrower edit `payment-preference` would let it edit every borrower's. So each subname points to its own resolver proxy, deployed through the ENSv2 VerifiableFactory.

**Why the lock holds:** the borrower owns the subname token but has no registry roles (role bitmap `0`). It therefore can't replace the resolver or subregistry, and it holds setter roles only for its ENSIP-26 keys. A dry run on a Sepolia fork confirmed it: as the borrower, changing the payment address, the payment preference, a loan record or the resolver all revert with `EACUnauthorizedAccountRoles`, and granting itself a role reverts with `EACCannotGrantRoles`. Updating its own endpoint succeeds.

**Limits to state openly:** this lock binds what the *name* says. Customers who pay the borrower's raw address bypass it. Namelien holds root roles on every borrower's resolver, so borrowers trust Namelien to release the route after repayment. ENSIP-31 is a draft standard, and Hedera's ERC-7930 encoding here (EIP-155 chain type, chain 296) is our reading of the specs.

Not built yet: lock/release scripts after repayment, and the authenticated borrower adapter that `agents/` calls.
