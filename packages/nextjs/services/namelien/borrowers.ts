import { TransactionReceiptNotFoundError } from "viem";
import {
  HEDERA_ACCOUNT_RE,
  PaymentRecordError,
  getEnsClient,
  isEnsName,
  resolvePaymentAccount,
} from "~~/services/namelien/paymentRecord";

/**
 * Evidence the underwriting service asks for about one borrower
 * (`GET /api/namelien/borrowers/:name`, contract in agents/README.md).
 *
 * - Accounts come from Namelien's borrower directory (`NAMELIEN_BORROWERS`),
 *   written when a borrower is onboarded with its own repayment account.
 * - Receipts are x402 settlements read from the mirror node: successful
 *   transfers to the borrower's accounts whose fee payer is our facilitator,
 *   which only ever settles payments for this resource server.
 * - The lock holds only while the lock transaction is confirmed on Sepolia and
 *   the name's Hedera address record still points at the repayment account.
 */

export type BorrowerEntry = { accountId: string; repaymentAccountId: string };

export type SettlementReceipt = {
  transactionId: string;
  payerAccountId: string;
  payToAccountId: string;
  amountTinybar: string;
};

export type BorrowerObservation = BorrowerEntry & {
  name: string;
  paymentLocked: boolean;
  lockReference: string;
  observedAt: string;
  receipts: SettlementReceipt[];
};

const REVENUE_WINDOW_SECONDS = 7 * 24 * 60 * 60;
const MAX_RECEIPTS = 1000;
const MAX_PAGES = 50;
const MIRROR_URL = process.env.HEDERA_MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";
const LOCK_REFERENCE_RE = /^sepolia:(0x[0-9a-f]{64})$/;

function parseJsonMap(name: string): Record<string, unknown> {
  const raw = process.env[name]?.trim();
  if (!raw) return {};
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be a JSON object`);
  return value as Record<string, unknown>;
}

/** `NAMELIEN_BORROWERS={"bob.namelien.eth":{"accountId":"0.0.1","repaymentAccountId":"0.0.2"}}` */
export function borrowerDirectory(): Record<string, BorrowerEntry> {
  const entries = Object.entries(parseJsonMap("NAMELIEN_BORROWERS")).map(([name, value]) => {
    const entry = value as Partial<BorrowerEntry> | null;
    const accountId = entry?.accountId ?? "";
    const repaymentAccountId = entry?.repaymentAccountId ?? "";
    if (
      !isEnsName(name) ||
      !HEDERA_ACCOUNT_RE.test(accountId) ||
      !HEDERA_ACCOUNT_RE.test(repaymentAccountId) ||
      accountId === repaymentAccountId
    )
      throw new Error(`Invalid NAMELIEN_BORROWERS entry for ${name}`);
    return [name, { accountId, repaymentAccountId }] as const;
  });
  return Object.fromEntries(entries);
}

type MirrorTransfer = { account?: unknown; amount?: unknown };
type MirrorTransaction = {
  transaction_id?: unknown;
  consensus_timestamp?: unknown;
  name?: unknown;
  nonce?: unknown;
  scheduled?: unknown;
  result?: unknown;
  transfers?: MirrorTransfer[];
};

function tinybars(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new Error("Mirror node returned an unsafe amount");
}

/**
 * Read one mirror transaction as an x402 settlement to `payee`, or `undefined`
 * if it is not one: the facilitator paid the fee, the payee's net credit is
 * the price, and exactly one other account paid at least that much.
 */
export function x402Receipt(
  tx: MirrorTransaction,
  payee: string,
  facilitatorAccountId: string,
): SettlementReceipt | undefined {
  if (tx.result !== "SUCCESS" || tx.name !== "CRYPTOTRANSFER" || tx.nonce !== 0 || tx.scheduled === true) return;
  if (typeof tx.transaction_id !== "string" || !tx.transaction_id.startsWith(`${facilitatorAccountId}-`)) return;
  const net = new Map<string, bigint>();
  for (const transfer of tx.transfers ?? []) {
    if (typeof transfer.account !== "string") return;
    net.set(transfer.account, (net.get(transfer.account) ?? 0n) + tinybars(transfer.amount));
  }
  const amount = net.get(payee) ?? 0n;
  const payers = [...net].filter(([id, value]) => value < 0n && id !== facilitatorAccountId);
  if (amount <= 0n || payers.length !== 1 || payers[0][1] > -amount) return;
  return {
    transactionId: tx.transaction_id,
    payerAccountId: payers[0][0],
    payToAccountId: payee,
    amountTinybar: amount.toString(),
  };
}

/** x402 settlements to any of `payees` in the revenue window, newest first. */
export async function settledReceipts(
  payees: string[],
  facilitatorAccountId: string,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
): Promise<SettlementReceipt[]> {
  const found = new Map<string, { receipt: SettlementReceipt; at: string }>();
  for (const payee of payees) {
    const query = new URLSearchParams({
      "account.id": payee,
      timestamp: `gte:${Math.floor(now / 1000) - REVENUE_WINDOW_SECONDS}`,
      result: "success",
      transactiontype: "CRYPTOTRANSFER",
      type: "credit",
      limit: "100",
      order: "desc",
    });
    let next: string | null = `/api/v1/transactions?${query}`;
    for (let page = 0; next; page++) {
      if (page >= MAX_PAGES) throw new Error("Settlement history exceeds the mirror page budget");
      const url = new URL(next, MIRROR_URL);
      if (url.origin !== new URL(MIRROR_URL).origin) throw new Error("Invalid mirror pagination link");
      const response = await fetcher(url, { signal: AbortSignal.timeout(10_000), redirect: "error" });
      if (!response.ok) throw new Error(`Mirror node unavailable (${response.status})`);
      const data = (await response.json()) as { transactions?: MirrorTransaction[]; links?: { next?: string | null } };
      if (!Array.isArray(data.transactions)) throw new Error("Invalid mirror history");
      for (const tx of data.transactions) {
        const receipt = x402Receipt(tx, payee, facilitatorAccountId);
        if (receipt) found.set(receipt.transactionId, { receipt, at: String(tx.consensus_timestamp) });
      }
      next = data.links?.next ?? null;
    }
  }
  return [...found.values()]
    .sort((a, b) => Number(b.at) - Number(a.at))
    .slice(0, MAX_RECEIPTS)
    .map(({ receipt }) => receipt);
}

/**
 * Lock status for a name. The confirmed lock transaction comes from Apurva's
 * ENS module (until it serves one, from `NAMELIEN_PAYMENT_LOCKS`, a JSON map of
 * name to `sepolia:<tx hash>`); the address record is re-read every time.
 */
export async function paymentLock(
  name: string,
  repaymentAccountId: string,
): Promise<{ locked: boolean; reference: string }> {
  const unlocked = { locked: false, reference: "" };
  const reference = parseJsonMap("NAMELIEN_PAYMENT_LOCKS")[name];
  if (reference === undefined) return unlocked;
  const hash = typeof reference === "string" ? LOCK_REFERENCE_RE.exec(reference)?.[1] : undefined;
  if (!hash) throw new Error(`Invalid NAMELIEN_PAYMENT_LOCKS entry for ${name}`);
  try {
    const receipt = await getEnsClient().getTransactionReceipt({ hash: hash as `0x${string}` });
    if (receipt.status !== "success") return unlocked;
    const { accountId } = await resolvePaymentAccount(name);
    return accountId === repaymentAccountId ? { locked: true, reference: reference as string } : unlocked;
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError || error instanceof PaymentRecordError) return unlocked;
    throw error;
  }
}

/** Build the adapter response for `name`, or `null` if it is not a Namelien borrower. */
export async function observeBorrower(name: string): Promise<BorrowerObservation | null> {
  const entry = borrowerDirectory()[name];
  if (!entry) return null;
  const facilitatorAccountId = process.env.NAMELIEN_FACILITATOR_ACCOUNT_ID ?? "";
  if (!HEDERA_ACCOUNT_RE.test(facilitatorAccountId)) throw new Error("NAMELIEN_FACILITATOR_ACCOUNT_ID is not set");
  const observedAt = new Date();
  const [lock, receipts] = await Promise.all([
    paymentLock(name, entry.repaymentAccountId),
    settledReceipts([entry.accountId, entry.repaymentAccountId], facilitatorAccountId, observedAt.getTime()),
  ]);
  return {
    name,
    ...entry,
    paymentLocked: lock.locked,
    lockReference: lock.reference,
    observedAt: observedAt.toISOString(),
    receipts,
  };
}
