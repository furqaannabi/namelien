// Issue <label>.namelien.eth to a borrower by hand (src/issue.ts does the work;
// the keeper's POST /onboard issues names on request too).
import { parseArgs } from "node:util";
import { isAddress } from "viem";
import { signer } from "../src/ensv2.ts";
import { issueName } from "../src/issue.ts";

const { values } = parseArgs({
  options: {
    label: { type: "string" },
    borrower: { type: "string" },
    "hedera-account": { type: "string" },
    "repayment-account": { type: "string" },
    "agent-context": { type: "string" },
    "endpoint-web": { type: "string" },
    "endpoint-mcp": { type: "string" },
    "endpoint-a2a": { type: "string" },
  },
});
const usage =
  "npm run issue -- --label bob --borrower 0x<borrower EVM address> --hedera-account 0.0.<borrower> --repayment-account 0.0.<repayment> [--endpoint-web https://...] [--endpoint-mcp ...] [--endpoint-a2a ...] [--agent-context ...]";
if (!values.label || !values.borrower || !values["hedera-account"] || !values["repayment-account"])
  throw new Error(`Missing arguments. Usage:\n  ${usage}`);
if (!isAddress(values.borrower)) throw new Error("--borrower must be an Ethereum address");

console.log(`Issuing ${values.label}.namelien.eth to ${values.borrower}`);
const issued = await issueName(signer(), {
  label: values.label,
  borrower: values.borrower,
  hederaAccount: values["hedera-account"],
  repaymentAccount: values["repayment-account"],
  endpoints: {
    "agent-context": values["agent-context"],
    "endpoint-web": values["endpoint-web"],
    "endpoint-mcp": values["endpoint-mcp"],
    "endpoint-a2a": values["endpoint-a2a"],
  },
});

console.log(`Done. ${issued.name}
  owner:              ${values.borrower}
  resolver:           ${issued.resolver}
  borrower account:   ${values["hedera-account"]}
  repayment account:  ${values["repayment-account"]}
Check it with: npm run show -- ${values.label}`);
