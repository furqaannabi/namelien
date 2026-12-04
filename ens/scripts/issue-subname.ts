// Issue <label>.namelien.eth to a borrower.
//
// Each borrower gets its own Permissioned Resolver: ENSv2 scopes record
// permissions by key or coin type, not by name, so a shared resolver would let
// one borrower's grants cover every borrower's records.
//
// The name is issued with its payment route held by Namelien (the borrower
// gets no role on it): the Hedera address record points at the repayment
// account and the ENSIP-31 payment preference says "native HBAR on Hedera".
// The borrower owns the subname and may edit only its ENSIP-26 agent records.
// Releasing the payment route after repayment is a separate step.
import { parseArgs } from "node:util";
import { encodeFunctionData, getAddress, isAddress, type Hex } from "viem";
import {
  ALL_ROLES,
  BORROWER_TEXT_KEYS,
  ENS,
  HEDERA_COIN_TYPE,
  HEDERA_TESTNET_CHAIN_ID,
  hederaAccount,
  label as checkLabel,
  longZeroAddress,
  nativeAssetPreference,
  PARENT_NAME,
  parentState,
  PAYMENT_PREFERENCE_KEY,
  resolverAbi,
  setterCall,
  signer,
  TEXT_KEYS,
  userRegistryAbi,
  ZERO_ADDRESS,
} from "../src/ensv2.ts";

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

const sublabel = checkLabel(values.label);
const name = `${sublabel}.${PARENT_NAME}`;
const borrower = getAddress(values.borrower);
const borrowerAccount = values["hedera-account"];
const repaymentAccount = values["repayment-account"];
hederaAccount(borrowerAccount);
hederaAccount(repaymentAccount);
if (borrowerAccount === repaymentAccount)
  throw new Error("The repayment account must differ from the borrower's own account");

const { account, client, write, deployProxy } = signer();
if (borrower.toLowerCase() === account.address.toLowerCase())
  throw new Error("The borrower must not be the Namelien wallet");
const parent = await parentState(client);
if (parent.subregistry === ZERO_ADDRESS)
  throw new Error(`${PARENT_NAME} has no subname registry yet: run npm run setup-subregistry first`);
const registry = parent.subregistry;
const existing = await client.readContract({
  address: registry,
  abi: userRegistryAbi,
  functionName: "getResolver",
  args: [sublabel],
});
if (existing !== ZERO_ADDRESS) throw new Error(`${name} is already issued (resolver ${existing})`);

console.log(`Issuing ${name} to ${borrower}`);
const resolver = await deployProxy(
  "deploy borrower resolver",
  ENS.resolverImpl,
  `namelien:resolver:${name}`,
  encodeFunctionData({
    abi: resolverAbi,
    functionName: "initialize",
    args: [[{ account: account.address, roleBitmap: ALL_ROLES }], []],
  }),
);

const endpoints: [string, string | undefined][] = [
  ["agent-context", values["agent-context"]],
  ["agent-endpoint[mcp]", values["endpoint-mcp"]],
  ["agent-endpoint[a2a]", values["endpoint-a2a"]],
  ["agent-endpoint[web]", values["endpoint-web"]],
];
const calls: Hex[] = [
  setterCall("address", name, HEDERA_COIN_TYPE, longZeroAddress(repaymentAccount)),
  setterCall("data", name, PAYMENT_PREFERENCE_KEY, nativeAssetPreference(HEDERA_TESTNET_CHAIN_ID)),
  setterCall("text", name, TEXT_KEYS.hederaAccount, borrowerAccount),
  setterCall("text", name, TEXT_KEYS.repaymentAccount, repaymentAccount),
  setterCall("text", name, TEXT_KEYS.loanStatus, "none"),
  setterCall("text", name, TEXT_KEYS.creditLimit, "0"),
  setterCall("text", name, TEXT_KEYS.outstanding, "0"),
  ...endpoints.filter(([, value]) => value).map(([key, value]) => setterCall("text", name, key, value)),
  // The borrower may edit exactly these ENSIP-26 keys on this resolver.
  ...BORROWER_TEXT_KEYS.map((key) =>
    encodeFunctionData({
      abi: resolverAbi,
      functionName: "grantSetterRoles",
      args: [setterCall("text", name, key), borrower],
    }),
  ),
];
await write("set records and borrower permissions", {
  address: resolver,
  abi: resolverAbi,
  functionName: "multicall",
  args: [calls],
});

// The borrower owns the token but gets no registry roles (bitmap 0), so it
// cannot swap the resolver or subregistry to escape the payment lock.
await write(`register ${name}`, {
  address: registry,
  abi: userRegistryAbi,
  functionName: "register",
  args: [sublabel, borrower, ZERO_ADDRESS, resolver, 0n, parent.expiry],
});

console.log(`Done. ${name}
  owner:              ${borrower}
  resolver:           ${resolver}
  borrower account:   ${borrowerAccount}
  repayment account:  ${repaymentAccount} (${longZeroAddress(repaymentAccount)})
Check it with: npm run show -- ${sublabel}`);
