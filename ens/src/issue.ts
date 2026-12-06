// Issue <label>.namelien.eth to a borrower: shared by the issue script and the
// keeper's POST /onboard.
//
// Each borrower gets its own Permissioned Resolver: ENSv2 scopes record
// permissions by key or coin type, not by name, so a shared resolver would let
// one borrower's grants cover every borrower's records.
//
// The name is issued with its payment route held by Namelien (the borrower
// gets no role on it): the Hedera address record points at the repayment
// account and the ENSIP-31 payment preference says "native HBAR on Hedera".
// The borrower owns the subname and may edit only its ENSIP-26 agent records.
// Releasing the payment route after repayment is the keeper's job.
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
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
  type signer,
  TEXT_KEYS,
  userRegistryAbi,
  ZERO_ADDRESS,
} from "./ensv2.ts";

export type IssueRequest = {
  label: string;
  borrower: Address; // owns the subname: the borrower's EVM address
  hederaAccount: string; // the borrower's own account
  repaymentAccount: string; // where customers pay while a loan is open
  endpoints?: Partial<Record<"agent-context" | "endpoint-web" | "endpoint-mcp" | "endpoint-a2a", string>>;
};

export type Issued = { name: string; resolver: Address; transactionHash: Hex };

/** Who owns <label>.namelien.eth, or undefined if nobody does. */
export async function nameOwner(ens: Pick<ReturnType<typeof signer>, "client">, label: string): Promise<Address | undefined> {
  const parent = await parentState(ens.client);
  if (parent.subregistry === ZERO_ADDRESS) return undefined;
  const owner = await ens.client.readContract({
    address: parent.subregistry,
    abi: userRegistryAbi,
    functionName: "findOwner",
    args: [checkLabel(label)],
  });
  return owner === ZERO_ADDRESS ? undefined : owner;
}

/** Whether <label>.namelien.eth is taken. */
export async function isIssued(ens: ReturnType<typeof signer>, label: string): Promise<boolean> {
  const parent = await parentState(ens.client);
  const resolver = await ens.client.readContract({
    address: parent.subregistry,
    abi: userRegistryAbi,
    functionName: "getResolver",
    args: [checkLabel(label)],
  });
  return resolver !== ZERO_ADDRESS;
}

export async function issueName(ens: ReturnType<typeof signer>, request: IssueRequest): Promise<Issued> {
  const sublabel = checkLabel(request.label);
  const name = `${sublabel}.${PARENT_NAME}`;
  const borrower = getAddress(request.borrower);
  hederaAccount(request.hederaAccount);
  hederaAccount(request.repaymentAccount);
  if (request.hederaAccount === request.repaymentAccount)
    throw new Error("The repayment account must differ from the borrower's own account");
  if (borrower.toLowerCase() === ens.account.address.toLowerCase())
    throw new Error("The borrower must not be the Namelien wallet");

  const parent = await parentState(ens.client);
  if (parent.subregistry === ZERO_ADDRESS)
    throw new Error(`${PARENT_NAME} has no subname registry yet: run npm run setup-subregistry first`);
  const registry = parent.subregistry;
  const existing = await ens.client.readContract({
    address: registry,
    abi: userRegistryAbi,
    functionName: "getResolver",
    args: [sublabel],
  });
  if (existing !== ZERO_ADDRESS) throw new Error(`${name} is already issued (resolver ${existing})`);

  const resolver = await ens.deployProxy(
    `deploy resolver for ${name}`,
    ENS.resolverImpl,
    `namelien:resolver:${name}`,
    encodeFunctionData({
      abi: resolverAbi,
      functionName: "initialize",
      args: [[{ account: ens.account.address, roleBitmap: ALL_ROLES }], []],
    }),
  );

  const endpoints = request.endpoints ?? {};
  const optional: [string, string | undefined][] = [
    ["agent-context", endpoints["agent-context"]],
    ["agent-endpoint[mcp]", endpoints["endpoint-mcp"]],
    ["agent-endpoint[a2a]", endpoints["endpoint-a2a"]],
    ["agent-endpoint[web]", endpoints["endpoint-web"]],
  ];
  const calls: Hex[] = [
    setterCall("address", name, HEDERA_COIN_TYPE, longZeroAddress(request.repaymentAccount)),
    setterCall("data", name, PAYMENT_PREFERENCE_KEY, nativeAssetPreference(HEDERA_TESTNET_CHAIN_ID)),
    setterCall("text", name, TEXT_KEYS.hederaAccount, request.hederaAccount),
    setterCall("text", name, TEXT_KEYS.repaymentAccount, request.repaymentAccount),
    setterCall("text", name, TEXT_KEYS.loanStatus, "none"),
    setterCall("text", name, TEXT_KEYS.creditLimit, "0"),
    setterCall("text", name, TEXT_KEYS.outstanding, "0"),
    ...optional.filter(([, value]) => value).map(([key, value]) => setterCall("text", name, key, value)),
    // The borrower may edit exactly these ENSIP-26 keys on this resolver.
    ...BORROWER_TEXT_KEYS.map((key) =>
      encodeFunctionData({
        abi: resolverAbi,
        functionName: "grantSetterRoles",
        args: [setterCall("text", name, key), borrower],
      }),
    ),
  ];
  await ens.write(`set records and permissions for ${name}`, {
    address: resolver,
    abi: resolverAbi,
    functionName: "multicall",
    args: [calls],
  });

  // The borrower owns the token but gets no registry roles (bitmap 0), so it
  // cannot swap the resolver or subregistry to escape the payment lock.
  const registered = await ens.write(`register ${name}`, {
    address: registry,
    abi: userRegistryAbi,
    functionName: "register",
    args: [sublabel, borrower, ZERO_ADDRESS, resolver, 0n, parent.expiry],
  });
  return { name, resolver, transactionHash: registered.transactionHash };
}
