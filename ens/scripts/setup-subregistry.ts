// One-time: give namelien.eth its own subname registry (an ENSv2 UserRegistry)
// owned by the Namelien wallet. Safe to rerun: it stops if one is already set.
import { encodeFunctionData } from "viem";
import {
  ALL_ROLES,
  ENS,
  PARENT_LABEL,
  PARENT_NAME,
  parentState,
  registryAbi,
  signer,
  userRegistryAbi,
  ZERO_ADDRESS,
} from "../src/ensv2.ts";

const { account, client, write, deployProxy } = signer();
const parent = await parentState(client);
if (parent.owner.toLowerCase() !== account.address.toLowerCase())
  throw new Error(`${PARENT_NAME} is owned by ${parent.owner}, not this key's ${account.address}`);
if (parent.subregistry !== ZERO_ADDRESS) {
  console.log(`${PARENT_NAME} already uses subregistry ${parent.subregistry}; nothing to do.`);
  process.exit(0);
}

console.log(`Creating the subname registry for ${PARENT_NAME} from ${account.address}`);
const registry = await deployProxy(
  "deploy UserRegistry",
  ENS.userRegistryImpl,
  `namelien:user-registry:${PARENT_NAME}`,
  encodeFunctionData({
    abi: userRegistryAbi,
    functionName: "initialize",
    args: [[{ account: account.address, roleBitmap: ALL_ROLES }]],
  }),
);
await write("set registry parent", {
  address: registry,
  abi: userRegistryAbi,
  functionName: "setParent",
  args: [ENS.ethRegistry, PARENT_LABEL],
});
await write(`point ${PARENT_NAME} at it`, {
  address: ENS.ethRegistry,
  abi: registryAbi,
  functionName: "setSubregistry",
  args: [parent.tokenId, registry],
});
console.log(`Done. Subname registry: ${registry}`);
