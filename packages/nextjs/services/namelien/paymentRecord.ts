import { type Address, createPublicClient, getAddress, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

/**
 * Resolve where a Namelien name wants to be paid.
 *
 * ENSIP-31 `payment-preference` only says which asset and chain a name
 * prefers; the account to pay is the name's address record for that chain.
 * For HBAR that is the ENSIP-11 address record of Hedera's EVM chain, holding
 * an account's EVM address, which this module maps to a `0.0.x` account id
 * (the facilitator only accepts account ids, never EVM aliases).
 *
 * While a loan is open that record points at the borrower's repayment
 * account, so both the resource server and the paying client read it fresh
 * on every payment and never cache it.
 */

/** Lowercase, already-normalised `.eth` names, matching the underwriting API. */
export const ENS_NAME_RE = /^(?=.{1,253}$)[a-z0-9]+(?:[-.][a-z0-9]+)*\.eth$/;
export const HEDERA_ACCOUNT_RE = /^0\.0\.[1-9]\d{0,18}$/;

/** ENSIP-11 coin type of Hedera testnet's EVM chain (chain id 296). */
export const HEDERA_TESTNET_COIN_TYPE = 0x80000000n | 296n;

const MIRROR_URL = process.env.HEDERA_MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";

export class PaymentRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentRecordError";
  }
}

export function isEnsName(value: string): boolean {
  return ENS_NAME_RE.test(value);
}

let ensClient: ReturnType<typeof createPublicClient> | null = null;

/** Sepolia client for ENS reads; `ENS_RPC_URL` overrides viem's public default. */
export function getEnsClient() {
  ensClient ??= createPublicClient({ chain: sepolia, transport: http(process.env.ENS_RPC_URL || undefined) });
  return ensClient;
}

/**
 * Map a Hedera EVM address to its account id: long-zero addresses encode the
 * account number directly, aliases are looked up on the mirror node.
 */
export async function hederaAccountForEvmAddress(address: Address, fetcher: typeof fetch = fetch): Promise<string> {
  const hex = getAddress(address).slice(2).toLowerCase();
  if (hex.startsWith("0".repeat(24))) {
    const num = BigInt(`0x${hex.slice(24)}`);
    if (num > 0n) return `0.0.${num}`;
  }
  const response = await fetcher(new URL(`/api/v1/accounts/0x${hex}`, MIRROR_URL), {
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
  });
  if (response.status === 404) throw new PaymentRecordError(`No Hedera account owns ${address}`);
  if (!response.ok) throw new Error(`Mirror node unavailable (${response.status})`);
  const accountId = ((await response.json()) as { account?: unknown }).account;
  if (typeof accountId !== "string" || !HEDERA_ACCOUNT_RE.test(accountId))
    throw new Error("Mirror node returned an invalid account id");
  return accountId;
}

/**
 * Read a name's current Hedera payment destination.
 *
 * @throws {PaymentRecordError} When the name has no Hedera address record.
 */
export async function resolvePaymentAccount(name: string): Promise<{ accountId: string; evmAddress: Address }> {
  if (!isEnsName(name)) throw new PaymentRecordError(`Not a normalised .eth name: ${name}`);
  const evmAddress = await getEnsClient().getEnsAddress({
    name: normalize(name),
    coinType: HEDERA_TESTNET_COIN_TYPE,
    ...(process.env.ENS_UNIVERSAL_RESOLVER && {
      universalResolverAddress: getAddress(process.env.ENS_UNIVERSAL_RESOLVER),
    }),
  });
  if (!evmAddress) throw new PaymentRecordError(`${name} has no Hedera payment address`);
  return { accountId: await hederaAccountForEvmAddress(evmAddress), evmAddress };
}

/**
 * Client side of "pay by name": keep only the x402 options that pay `name`'s
 * current payment account, resolved independently of the server that sent
 * the challenge.
 *
 * @throws {PaymentRecordError} When no option pays the name's account.
 */
export async function requirePayToName<T extends { accepts: ReadonlyArray<{ payTo: string }> }>(
  paymentRequired: T,
  name: string,
  resolve: typeof resolvePaymentAccount = resolvePaymentAccount,
): Promise<T> {
  const { accountId } = await resolve(name);
  const accepts = paymentRequired.accepts.filter(option => option.payTo === accountId);
  if (!accepts.length) {
    const asked = [...new Set(paymentRequired.accepts.map(option => option.payTo))].join(", ") || "nothing";
    throw new PaymentRecordError(
      `Refusing to pay: the server asked for ${asked}, but ${name}'s payment record says ${accountId}`,
    );
  }
  return { ...paymentRequired, accepts };
}
