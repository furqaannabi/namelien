// x402 settlements read from the Hedera mirror node. The self-hosted
// facilitator settles every payment for our resource server and nothing else:
// each settlement is a CRYPTOTRANSFER whose transaction ID (and so its fee)
// belongs to the facilitator. A borrower's revenue is therefore every such
// transfer into its own or repayment account. Nothing has to be reported or
// stored, and a restart loses nothing. The underwriter re-verifies each
// receipt on the mirror node before counting it.

export type Receipt = {
  transactionId: string;
  payerAccountId: string;
  payToAccountId: string;
  amountTinybar: string;
};

type MirrorTransfer = { account?: unknown; amount?: unknown };
export type MirrorTransaction = {
  transaction_id?: unknown;
  consensus_timestamp?: unknown;
  name?: unknown;
  nonce?: unknown;
  scheduled?: unknown;
  result?: unknown;
  transfers?: MirrorTransfer[];
};

export const MIRROR_URL = "https://testnet.mirrornode.hedera.com";
// agents/ counts the last 7 days of revenue; its limits on receipts and pages.
const WINDOW_SECONDS = 7 * 24 * 60 * 60;
const MAX_RECEIPTS = 1000;
const MAX_PAGES = 50;

// The public mirror sometimes refuses new connections, in bursts, or leaves a
// request hanging. A GET is safe to retry; HTTP error statuses are not retried.
// Four 5-second attempts usually fit the underwriter's 15-second deadline.
async function get(fetcher: typeof fetch, url: URL): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetcher(url, { signal: AbortSignal.timeout(5_000), redirect: "error" });
    } catch (error) {
      const hung = error instanceof DOMException && error.name === "TimeoutError";
      if (attempt >= 4 || !(error instanceof TypeError || hung)) throw error;
      await new Promise((done) => setTimeout(done, 200 * 2 ** attempt));
    }
  }
}

function tinybars(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new Error("Mirror node returned an unsafe amount");
}

// One mirror transaction as an x402 settlement to `payee`, or undefined if it
// isn't one: the facilitator paid the fee, the payee's net credit is the price,
// and exactly one other account paid at least that much.
export function x402Receipt(tx: MirrorTransaction, payee: string, facilitatorAccountId: string): Receipt | undefined {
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

export type SettlementOptions = {
  facilitatorAccountId: string;
  mirrorUrl?: string;
  now?: number;
  fetcher?: typeof fetch;
};

// x402 settlements to any of `payees` in the revenue window, newest first.
// Any mirror failure throws, so the adapter fails closed.
export async function settledReceipts(payees: string[], options: SettlementOptions): Promise<Receipt[]> {
  const { facilitatorAccountId, mirrorUrl = MIRROR_URL, now = Date.now(), fetcher = fetch } = options;
  const origin = new URL(mirrorUrl).origin;
  const found = new Map<string, { receipt: Receipt; at: number }>();
  for (const payee of payees) {
    const query = new URLSearchParams({
      "account.id": payee,
      timestamp: `gte:${Math.floor(now / 1000) - WINDOW_SECONDS}`,
      result: "success",
      transactiontype: "CRYPTOTRANSFER",
      type: "credit",
      limit: "100",
      order: "desc",
    });
    let next: string | null = `/api/v1/transactions?${query}`;
    for (let page = 0; next; page++) {
      if (page >= MAX_PAGES) throw new Error("Settlement history exceeds the mirror page budget");
      const url = new URL(next, mirrorUrl);
      if (url.origin !== origin) throw new Error("Invalid mirror pagination link");
      const response = await get(fetcher, url);
      if (!response.ok) throw new Error(`Mirror node unavailable (${response.status})`);
      const data = (await response.json()) as { transactions?: MirrorTransaction[]; links?: { next?: string | null } };
      if (!Array.isArray(data.transactions)) throw new Error("Invalid mirror history");
      for (const tx of data.transactions) {
        const receipt = x402Receipt(tx, payee, facilitatorAccountId);
        if (receipt) found.set(receipt.transactionId, { receipt, at: Number(tx.consensus_timestamp) });
      }
      next = data.links?.next ?? null;
    }
  }
  return [...found.values()]
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_RECEIPTS)
    .map(({ receipt }) => receipt);
}
