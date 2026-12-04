// Reads one borrower name's on-chain state at a single block, so every field
// (records, permissions, lock reference) describes the same moment.
import { decodeFunctionResult, encodeFunctionData, namehash, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import {
  accountFromLongZero,
  BORROWER_TEXT_KEYS,
  dnsEncode,
  ENS,
  factoryAbi,
  HEDERA_COIN_TYPE,
  label as checkLabel,
  PARENT_NAME,
  parentState,
  PAYMENT_PREFERENCE_KEY,
  resolverAbi,
  setterCall,
  TEXT_KEYS,
  userRegistryAbi,
  ZERO_ADDRESS,
} from "./ensv2.ts";

const readAbi = parseAbi([
  "function text(bytes32 node, string key) view returns (string)",
  "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
  "function data(bytes32 node, string key) view returns (bytes)",
]);
const ROLE_SET_ADDRESS = 1n;
const ROLE_SET_DATA = 1n << 24n;
// Registry roles that would let a holder re-point the name and escape the lock.
const ESCAPE_ROLES = [1n << 20n, 1n << 24n, (1n << 20n) << 128n, (1n << 24n) << 128n].reduce((a, b) => a | b);

// Only direct subnames of namelien.eth, already normalized (lowercase ASCII).
export function borrowerLabel(name: string): string {
  const suffix = `.${PARENT_NAME}`;
  if (!name.endsWith(suffix)) throw new Error(`Not a ${PARENT_NAME} subname`);
  return checkLabel(name.slice(0, -suffix.length));
}

export type BorrowerState = {
  name: string;
  blockNumber: bigint;
  namelien: Address;
  owner: Address;
  resolver: Address;
  accountId?: string;
  repaymentAccountId?: string;
  // eth.namelien.repayment-account: where a lock points the route.
  savedRepaymentAccountId?: string;
  route: Hex;
  preference: Hex;
  texts: Record<string, string>;
  borrowerCanEditEndpoints: boolean;
  locked: boolean;
  lockProblems: string[];
};

export async function readBorrower(
  client: PublicClient,
  name: string,
  blockNumber?: bigint,
): Promise<BorrowerState | undefined> {
  const sublabel = borrowerLabel(name);
  const at = blockNumber ?? (await client.getBlockNumber());
  const parent = await parentState(client, at);
  if (parent.subregistry === ZERO_ADDRESS) return undefined;
  const registry = parent.subregistry;
  const call = <T>(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[]) =>
    client.readContract({ address, abi, functionName, args, blockNumber: at } as never) as Promise<T>;

  const [owner, resolver, tokenId] = await Promise.all([
    call<Address>(registry, userRegistryAbi, "findOwner", [sublabel]),
    call<Address>(registry, userRegistryAbi, "getResolver", [sublabel]),
    call<bigint>(registry, userRegistryAbi, "findTokenId", [sublabel]),
  ]);
  if (owner === ZERO_ADDRESS || resolver === ZERO_ADDRESS) return undefined;

  const dns = dnsEncode(name);
  const node = namehash(name);
  const read = async (functionName: "text" | "addr" | "data", args: readonly unknown[]) =>
    decodeFunctionResult({
      abi: readAbi,
      functionName,
      data: await call<Hex>(resolver, resolverAbi, "resolve", [
        dns,
        encodeFunctionData({ abi: readAbi, functionName, args } as never),
      ]),
    } as never) as unknown as string;
  // The resolver itself reports which resource and role guard a setter.
  const canSet = async (setter: Hex, who: Address) => {
    const [, resource, role] = await call<[Hex, bigint, bigint]>(resolver, resolverAbi, "decodeSetter", [setter]);
    return call<boolean>(resolver, resolverAbi, "hasRoles", [resource, role, who]);
  };

  const [implementation, route, preference, texts, namelienHoldsRoute, borrowerRoute, borrowerPreference, borrowerRoot, borrowerEscape, endpoint] =
    await Promise.all([
      call<Address>(ENS.factory, factoryAbi, "verifyContract", [resolver]),
      read("addr", [node, HEDERA_COIN_TYPE]) as Promise<unknown> as Promise<Hex>,
      read("data", [node, PAYMENT_PREFERENCE_KEY]) as Promise<unknown> as Promise<Hex>,
      Promise.all(
        [...Object.values(TEXT_KEYS), ...BORROWER_TEXT_KEYS].map(async (key) => [key, await read("text", [node, key])]),
      ).then(Object.fromEntries) as Promise<Record<string, string>>,
      call<boolean>(resolver, resolverAbi, "hasRootRoles", [ROLE_SET_ADDRESS | ROLE_SET_DATA, parent.owner]),
      canSet(setterCall("address", name, HEDERA_COIN_TYPE), owner),
      canSet(setterCall("data", name, PAYMENT_PREFERENCE_KEY), owner),
      call<bigint>(resolver, resolverAbi, "roles", [0n, owner]),
      call<boolean>(registry, userRegistryAbi, "hasRoles", [tokenId, ESCAPE_ROLES, owner]),
      canSet(setterCall("text", name, "agent-endpoint[web]"), owner),
    ]);

  const repaymentAccountId = route === "0x" ? undefined : accountFromLongZero(route);
  const accountId = /^0\.0\.[1-9]\d{0,18}$/.test(texts[TEXT_KEYS.hederaAccount] ?? "")
    ? texts[TEXT_KEYS.hederaAccount]
    : undefined;
  const savedRepayment = texts[TEXT_KEYS.repaymentAccount] ?? "";
  const savedRepaymentAccountId = /^0\.0\.[1-9]\d{0,18}$/.test(savedRepayment) ? savedRepayment : undefined;
  const lockProblems = [
    implementation.toLowerCase() !== ENS.resolverImpl && "resolver is not an ENSv2 Permissioned Resolver from the official factory",
    !repaymentAccountId && "payment address is not a Hedera account",
    repaymentAccountId !== undefined &&
      repaymentAccountId === accountId &&
      "payment address is the borrower's own account (released)",
    preference === "0x" && "payment preference is unset",
    !namelienHoldsRoute && "Namelien does not control the payment records",
    borrowerRoute && "borrower can edit the payment address",
    borrowerPreference && "borrower can edit the payment preference",
    borrowerRoot !== 0n && "borrower holds resolver-wide roles",
    borrowerEscape && "borrower can replace the resolver or subregistry",
  ].filter((problem): problem is string => typeof problem === "string");

  return {
    name,
    blockNumber: at,
    namelien: parent.owner,
    owner,
    resolver,
    accountId,
    repaymentAccountId,
    savedRepaymentAccountId,
    route,
    preference,
    texts,
    borrowerCanEditEndpoints: endpoint,
    locked: lockProblems.length === 0,
    lockProblems,
  };
}
