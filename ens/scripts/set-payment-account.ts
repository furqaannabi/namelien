// Point a borrower name's Hedera payment address (ENSIP-11 coin type 2147483944)
// at an account, and optionally update the borrower's own-account record, in one
// transaction. Namelien-only records: the borrower's permissions do not change.
//
//   no loan open:  --account <borrower's own account>
//   loan open:     --account <repayment account>   (the printed tx is the lock reference)
import { parseArgs } from "node:util";
import { namehash, type Hex } from "viem";
import { readBorrower } from "../src/borrower.ts";
import {
  HEDERA_COIN_TYPE,
  hederaAccount,
  label as checkLabel,
  longZeroAddress,
  PARENT_NAME,
  resolverAbi,
  setterCall,
  signer,
  TEXT_KEYS,
} from "../src/ensv2.ts";

const { values } = parseArgs({
  options: {
    label: { type: "string" },
    account: { type: "string" },
    "hedera-account": { type: "string" },
  },
});
if (!values.label || !values.account)
  throw new Error(
    "Usage: npm run set-payment-account -- --label bob --account 0.0.<payee> [--hedera-account 0.0.<borrower's own>]",
  );
const name = `${checkLabel(values.label)}.${PARENT_NAME}`;
hederaAccount(values.account);
if (values["hedera-account"]) hederaAccount(values["hedera-account"]);

const { account, client, write } = signer();
const before = await readBorrower(client, name);
if (!before) throw new Error(`${name} is not issued`);
if (before.namelien.toLowerCase() !== account.address.toLowerCase())
  throw new Error(`This key (${account.address}) is not the ${PARENT_NAME} owner (${before.namelien})`);

const calls: Hex[] = [setterCall("address", name, HEDERA_COIN_TYPE, longZeroAddress(values.account))];
if (values["hedera-account"]) calls.push(setterCall("text", name, TEXT_KEYS.hederaAccount, values["hedera-account"]));

console.log(`${name}: payment address ${before.repaymentAccountId ?? before.route} -> ${values.account}`);
if (values["hedera-account"])
  console.log(`${name}: own account     ${before.accountId ?? "unset"} -> ${values["hedera-account"]}`);
const receipt = await write("set payment address", {
  address: before.resolver,
  abi: resolverAbi,
  functionName: "multicall",
  args: [calls],
});

// Read back at the confirmed block, straight from the name's resolver.
const after = await readBorrower(client, name, receipt.blockNumber);
if (after?.repaymentAccountId !== values.account) throw new Error(`Read-back mismatch: ${after?.repaymentAccountId}`);
if (values["hedera-account"] && after.accountId !== values["hedera-account"])
  throw new Error(`Read-back mismatch: ${after.accountId}`);
console.log(`Confirmed in Sepolia block ${receipt.blockNumber}
  transaction:      ${receipt.transactionHash}
  lock reference:   sepolia:${receipt.transactionHash}  (only meaningful when --account is the repayment account)
  payment address:  ${after.route} (${after.repaymentAccountId})
  borrower locked out of payment records: ${after.locked ? "yes" : `no (${after.lockProblems.join("; ")})`}
  node:             ${namehash(name)}`);
