// Read-only: show namelien.eth, or one subname's records and whether its
// payment route is locked to Namelien. Needs no private key.
import { getEnsText } from "viem/actions";
import { readBorrower } from "../src/borrower.ts";
import { ENS, label as checkLabel, PARENT_NAME, parentState, readClient, TEXT_KEYS, ZERO_ADDRESS } from "../src/ensv2.ts";

const client = readClient();
const parent = await parentState(client);
console.log(`${PARENT_NAME}
  owner (Namelien): ${parent.owner}
  expires:          ${new Date(Number(parent.expiry) * 1000).toISOString()}
  subregistry:      ${parent.subregistry === ZERO_ADDRESS ? "none (run setup-subregistry)" : parent.subregistry}`);

const arg = process.argv[2];
if (!arg) process.exit(0);
const name = `${checkLabel(arg)}.${PARENT_NAME}`;
const state = await readBorrower(client, name);
if (!state) {
  console.log(`\n${name} is not issued.`);
  process.exit(1);
}

console.log(`
${name}  (block ${state.blockNumber})
  owner (borrower):  ${state.owner}
  resolver:          ${state.resolver}
  payment address:   ${state.route === "0x" ? "unset" : `${state.route} (${state.repaymentAccountId ?? "not a Hedera long-zero address"})`}
  payment pref:      ${state.preference === "0x" ? "unset" : state.preference}
  payment route:     ${state.locked ? "LOCKED to Namelien" : `NOT locked: ${state.lockProblems.join("; ")}`}
  borrower can edit endpoints: ${state.borrowerCanEditEndpoints ? "yes" : "no"}`);
for (const [key, value] of Object.entries(state.texts)) if (value) console.log(`  ${key.padEnd(34)} ${value}`);

// End-to-end check through the public ENSv2 resolution path, as a client would.
try {
  const viaUniversal = await getEnsText(client, {
    name,
    key: TEXT_KEYS.hederaAccount,
    universalResolverAddress: ENS.universalResolver,
  });
  console.log(
    `\n  universal resolver: ${
      viaUniversal === state.texts[TEXT_KEYS.hederaAccount]
        ? "resolves ✓"
        : viaUniversal === null
          ? "not visible yet (a public RPC node can lag a block or two behind; rerun shortly)"
          : `mismatch (${viaUniversal})`
    }`,
  );
} catch (error) {
  console.log(`\n  universal resolver: failed (${error instanceof Error ? error.message.split("\n")[0] : "unknown"})`);
}
