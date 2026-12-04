import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  http,
  keccak256,
  toHex,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import registryAbi from "./abi-PermissionedRegistry.ts";
import factoryAbi from "./abi-VerifiableFactory.ts";
import resolverAbi from "./abi-PermissionedResolver.ts";
import userRegistryAbi from "./abi-UserRegistry.ts";

export { registryAbi, factoryAbi, resolverAbi, userRegistryAbi };

// ENSv2 Beta on Sepolia (docs.ens.domains/learn/deployments, ABIs verified on Sourcify).
export const ENS = Object.freeze({
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  factory: "0xda70306c98e97ece36f997a21368e53298572991",
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  userRegistryImpl: "0x9bd8a88719068d09ecee662f36c0e3856708366a",
  universalResolver: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
} as const satisfies Record<string, Address>);

export const PARENT_LABEL = "namelien";
export const PARENT_NAME = `${PARENT_LABEL}.eth`;

// Every role and its admin role (the value the ENSv2 docs use for full control).
export const ALL_ROLES = BigInt(`0x${"1".repeat(64)}`);

// Hedera testnet EVM chain 296; ENSIP-11 coin type is 0x80000000 | chainId.
export const HEDERA_TESTNET_CHAIN_ID = 296;
export const HEDERA_COIN_TYPE = 0x8000_0000n | BigInt(HEDERA_TESTNET_CHAIN_ID);

// Records only Namelien may write. The payment route (address + payment
// preference) is the loan collateral; the namelien keys are loan state.
export const PAYMENT_PREFERENCE_KEY = "payment-preference";
export const TEXT_KEYS = Object.freeze({
  hederaAccount: "eth.namelien.hedera-account",
  loanStatus: "eth.namelien.loan-status",
  creditLimit: "eth.namelien.credit-limit-tinybar",
  outstanding: "eth.namelien.outstanding-tinybar",
  // Where the route goes while a loan is open; kept so a released name can be locked again.
  repaymentAccount: "eth.namelien.repayment-account",
});
// ENSIP-26 records the borrower always controls.
export const BORROWER_TEXT_KEYS = Object.freeze([
  "agent-context",
  "agent-endpoint[mcp]",
  "agent-endpoint[a2a]",
  "agent-endpoint[web]",
] as const);

export function label(value: string): string {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value))
    throw new Error(`Invalid label "${value}": use 1-63 of a-z, 0-9 and inner hyphens`);
  return value;
}

// DNS wire format, which the ENSv2 resolver setters take instead of a namehash.
export function dnsEncode(name: string): Hex {
  const bytes: number[] = [];
  for (const part of name.split(".")) {
    const encoded = new TextEncoder().encode(label(part));
    bytes.push(encoded.length, ...encoded);
  }
  bytes.push(0);
  return toHex(Uint8Array.from(bytes));
}

export function hederaAccount(value: string): bigint {
  const match = /^0\.0\.([1-9]\d{0,18})$/.exec(value);
  if (!match || BigInt(match[1]) >= 2n ** 63n)
    throw new Error(`Invalid Hedera account "${value}": expected 0.0.<num>`);
  return BigInt(match[1]);
}

// Hedera "long-zero" EVM address: shard (4 bytes), realm (8), num (8). Unlike an
// ECDSA alias, it is derived from the account ID alone, so the record cannot
// drift from the account the facilitator pays.
export function longZeroAddress(accountId: string): Address {
  return `0x${hederaAccount(accountId).toString(16).padStart(40, "0")}`;
}

export function accountFromLongZero(address: string): string | undefined {
  const match = /^0x0{24}([0-9a-fA-F]{16})$/.exec(address);
  if (!match) return undefined;
  const num = BigInt(`0x${match[1]}`);
  return num > 0n ? `0.0.${num}` : undefined;
}

// ENSIP-31 entry for a chain's native asset: an ERC-7930 v1 interoperable
// address with chain type eip155 (0x0000) and an empty target address.
export function nativeAssetPreference(chainId: number): Hex {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error("Invalid chain ID");
  let reference = chainId.toString(16);
  if (reference.length % 2) reference = `0${reference}`;
  const length = (reference.length / 2).toString(16).padStart(2, "0");
  return `0x00010000${length}${reference}00`;
}

export function setterCall(
  kind: "text" | "data" | "address",
  name: string,
  key: string | bigint,
  value: string | Hex = "0x",
): Hex {
  const dns = dnsEncode(name);
  if (kind === "text")
    return encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, key as string, value as string] });
  if (kind === "data")
    return encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [dns, key as string, value as Hex] });
  return encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns, key as bigint, value as Hex] });
}

export function readClient(): PublicClient {
  return createPublicClient({
    chain: sepolia,
    transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com"),
  });
}

export function signer() {
  // Wallet exports (MetaMask included) often omit the 0x prefix; accept both.
  const raw = process.env.NAMELIEN_ENS_PRIVATE_KEY?.trim().replace(/^0x/, "");
  if (!raw || !/^[0-9a-fA-F]{64}$/.test(raw))
    throw new Error("Set NAMELIEN_ENS_PRIVATE_KEY (64 hex characters, with or without 0x) in ens/.env");
  const account = privateKeyToAccount(`0x${raw}`);
  const client = readClient();
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(client.transport.url) });

  // Simulate first so a revert costs nothing and reports the decoded error.
  async function write(
    step: string,
    request: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] },
  ) {
    const { request: simulated } = await client.simulateContract({ ...request, account } as never);
    const hash = await wallet.writeContract(simulated as never);
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${step} reverted: ${hash}`);
    console.log(`  ✓ ${step}  https://sepolia.etherscan.io/tx/${hash}`);
    return receipt;
  }

  async function deployProxy(step: string, implementation: Address, salt: string, initData: Hex): Promise<Address> {
    const receipt = await write(step, {
      address: ENS.factory,
      abi: factoryAbi,
      functionName: "deployProxy",
      args: [implementation, BigInt(keccak256(toHex(salt))), initData],
    });
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== ENS.factory) continue;
      try {
        const event = decodeEventLog({ abi: factoryAbi, ...log });
        if (event.eventName === "ProxyDeployed") return event.args.proxyAddress;
      } catch {
        // Not a factory event.
      }
    }
    throw new Error(`${step}: no ProxyDeployed event in ${receipt.transactionHash}`);
  }

  return { account, client, write, deployProxy };
}

export async function parentState(client: PublicClient, blockNumber?: bigint) {
  const at = { address: ENS.ethRegistry, abi: registryAbi, args: [PARENT_LABEL], blockNumber } as const;
  const [owner, expiry, tokenId, subregistry] = await Promise.all([
    client.readContract({ ...at, functionName: "findOwner" }),
    client.readContract({ ...at, functionName: "findExpiry" }),
    client.readContract({ ...at, functionName: "findTokenId" }),
    client.readContract({ ...at, functionName: "getSubregistry" }),
  ]);
  return { owner, expiry, tokenId, subregistry };
}

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";
