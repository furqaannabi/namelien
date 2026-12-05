import {
  account,
  amount,
  object,
  POLICY,
  ServiceError,
  transactionId,
  type Borrower,
  type Revenue,
  type PaymentReceipt,
} from "./domain.ts";
import { type AccountKey, parseAccountKey } from "./apply.ts";

type Fetch = typeof globalThis.fetch;

function integer(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value))
    return BigInt(value);
  if (typeof value === "string" && /^-?(0|[1-9]\d{0,18})$/.test(value))
    return BigInt(value);
  throw new ServiceError(502, "Mirror node returned an unsafe monetary value");
}

export function matchingPayment(
  value: unknown,
  receipt: PaymentReceipt,
): boolean {
  const tx = object(value);
  if (
    tx.result !== "SUCCESS" ||
    tx.name !== "CRYPTOTRANSFER" ||
    tx.scheduled === true ||
    tx.nonce !== 0
  )
    return false;
  if (
    transactionId(tx.transaction_id) !== receipt.transactionId ||
    !Array.isArray(tx.transfers)
  )
    return false;
  const transfers = new Map<string, bigint>();
  for (const value of tx.transfers) {
    const transfer = object(value);
    const id = account(transfer.account);
    transfers.set(id, (transfers.get(id) ?? 0n) + integer(transfer.amount));
  }
  const expected = BigInt(amount(receipt.amountTinybar));
  return (
    expected > 0n &&
    transfers.get(receipt.payToAccountId) === expected &&
    (transfers.get(receipt.payerAccountId) ?? 0n) <= -expected
  );
}

export class MirrorNode {
  base: URL;
  fetcher: Fetch;
  constructor(
    base = "https://testnet.mirrornode.hedera.com",
    fetcher: Fetch = fetch,
  ) {
    this.base = new URL(base);
    this.fetcher = fetcher;
  }

  async get(path: string): Promise<Record<string, unknown>> {
    const url = new URL(path, this.base);
    if (url.origin !== this.base.origin || !url.pathname.startsWith("/api/v1/"))
      throw new ServiceError(502, "Invalid mirror pagination URL");
    let response: Response | undefined;
    // The public mirror sometimes refuses or drops a connection. A GET is safe
    // to retry; HTTP error statuses are not retried.
    for (let attempt = 1; !response; attempt++) {
      try {
        response = await this.fetcher(url, {
          signal: AbortSignal.timeout(15000),
          redirect: "error",
        });
      } catch (error) {
        if (attempt >= 4 || !(error instanceof TypeError)) throw error;
        await new Promise((done) => setTimeout(done, 200 * 2 ** attempt));
      }
    }
    if (!response.ok)
      throw new ServiceError(
        502,
        `Mirror node unavailable (${response.status})`,
      );
    return object(await response.json());
  }

  // The account's current key, for signed applications (src/apply.ts).
  async accountKey(accountId: string): Promise<AccountKey> {
    const data = await this.get(
      `/api/v1/accounts/${encodeURIComponent(account(accountId))}`,
    );
    return parseAccountKey(data.key);
  }

  async balance(
    accountId: string,
    afterTransactionId?: string,
  ): Promise<string> {
    const data = await this.get(`/api/v1/accounts/${account(accountId)}`);
    const snapshot = object(data.balance);
    const balance = integer(snapshot.balance);
    if (balance < 0n) throw new ServiceError(502, "Invalid pool balance");
    if (afterTransactionId) {
      const id = transactionId(afterTransactionId);
      const history = await this.get(`/api/v1/transactions/${id}`);
      const tx = Array.isArray(history.transactions)
        ? history.transactions
            .map(object)
            .find(
              (tx) =>
                tx.transaction_id === id &&
                tx.nonce === 0 &&
                tx.scheduled !== true,
            )
        : undefined;
      const nanos = (value: unknown): bigint => {
        if (typeof value !== "string" || !/^\d+\.\d{1,9}$/.test(value))
          throw new ServiceError(502, "Invalid mirror balance timestamp");
        const [seconds, fraction] = value.split(".");
        return (
          BigInt(seconds) * 1_000_000_000n + BigInt(fraction.padEnd(9, "0"))
        );
      };
      if (!tx || nanos(snapshot.timestamp) < nanos(tx.consensus_timestamp))
        throw new ServiceError(
          503,
          "Mirror balance has not caught up with the latest loan transfer",
        );
    }
    return balance.toString();
  }

  async payment(
    receipt: PaymentReceipt,
    after = "1970-01-01T00:00:00Z",
  ): Promise<boolean> {
    const data = await this.get(
      `/api/v1/transactions/${transactionId(receipt.transactionId)}`,
    );
    if (!Array.isArray(data.transactions))
      throw new ServiceError(502, "Invalid mirror transaction response");
    return data.transactions.some((value) => {
      const tx = object(value);
      const time =
        typeof tx.consensus_timestamp === "string"
          ? Number(tx.consensus_timestamp) * 1000
          : NaN;
      return (
        Number.isFinite(time) &&
        time >= Date.parse(after) &&
        time <= Date.now() &&
        matchingPayment(tx, receipt)
      );
    });
  }

  async revenue(
    borrower: Borrower,
    lenderAccountId: string,
    now = Date.now(),
  ): Promise<Revenue> {
    const start = now - POLICY.revenueWindowSeconds * 1000;
    const receipts = new Map<string, PaymentReceipt>();
    const payees = new Set([borrower.accountId, borrower.repaymentAccountId]);
    const excludedPayers = new Set([...payees, lenderAccountId]);
    for (const receipt of borrower.receipts) {
      if (!payees.has(receipt.payToAccountId))
        throw new ServiceError(
          502,
          "Receipt payee does not belong to borrower",
        );
      if (excludedPayers.has(receipt.payerAccountId)) continue;
      const prior = receipts.get(receipt.transactionId);
      if (prior && JSON.stringify(prior) !== JSON.stringify(receipt))
        throw new ServiceError(502, "Conflicting settlement references");
      receipts.set(receipt.transactionId, receipt);
    }
    let total = 0n;
    const seen = new Set<string>();
    for (const payee of payees) {
      const query = new URLSearchParams({
        "account.id": payee,
        timestamp: `gte:${Math.floor(start / 1000)}`,
        result: "success",
        transactiontype: "CRYPTOTRANSFER",
        type: "credit",
        limit: "100",
        order: "desc",
      });
      let next: string | null = `/api/v1/transactions?${query}`;
      const visited = new Set<string>();
      while (next) {
        if (visited.has(next) || visited.size >= 50)
          throw new ServiceError(
            502,
            "Mirror history is incomplete; narrow the revenue window",
          );
        visited.add(next);
        const data = await this.get(next);
        if (!Array.isArray(data.transactions))
          throw new ServiceError(502, "Invalid mirror history");
        for (const value of data.transactions) {
          const tx = object(value);
          const id = transactionId(tx.transaction_id);
          const receipt = receipts.get(id);
          if (!receipt || seen.has(id)) continue;
          if (
            typeof tx.consensus_timestamp !== "string" ||
            !/^\d+\.\d{1,9}$/.test(tx.consensus_timestamp)
          )
            throw new ServiceError(502, "Invalid consensus timestamp");
          const txTime = Number(tx.consensus_timestamp) * 1000;
          if (txTime < start || txTime > now || !matchingPayment(tx, receipt))
            continue;
          seen.add(id);
          total += BigInt(receipt.amountTinybar);
        }
        const link = object(data.links).next;
        if (link !== null && typeof link !== "string")
          throw new ServiceError(502, "Invalid mirror pagination");
        next = link;
      }
    }
    return {
      observedAt: new Date(now).toISOString(),
      windowStart: new Date(start).toISOString(),
      totalTinybar: total.toString(),
      transactionIds: [...seen].sort(),
    };
  }
}
