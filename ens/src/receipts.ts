// x402 settlement receipts reported by resource servers after a successful
// settle. Append-only JSON lines; one adapter process owns the file. The
// underwriter re-verifies every receipt against the mirror node, so this store
// only decides which settlements belong to which borrower.
import { mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export type Receipt = {
  transactionId: string;
  payerAccountId: string;
  payToAccountId: string;
  amountTinybar: string;
  borrowerName?: string;
  recordedAt: string;
};

export class InputError extends Error {}

const ACCOUNT = /^0\.0\.[1-9]\d{0,18}$/;
const AMOUNT = /^[1-9]\d{0,18}$/;
// Matches agents/ revenue history, with margin for clock and settlement delay.
const WINDOW_MS = 8 * 24 * 60 * 60 * 1000;
const MAX_RECEIPTS = 1000;

function field(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== "string" || !pattern.test(value)) throw new InputError(`Invalid ${label}`);
  return value;
}

// Accepts SDK (0.0.x@s.n) and mirror (0.0.x-s-n) forms; stores the mirror form,
// with the same normalization as agents/src/domain.ts.
export function transactionId(value: unknown): string {
  const id = field(value, /^0\.0\.[1-9]\d{0,18}[-@]\d{1,12}[-.]\d{1,9}$/, "transaction ID");
  const [, payer, seconds, nanos] = /^(0\.0\.\d+)[-@](\d+)[-.](\d+)$/.exec(id)!;
  return `${payer}-${seconds}-${id.includes("@") ? nanos.padEnd(9, "0") : nanos.padStart(9, "0")}`;
}

export function parseReceipt(value: unknown, now = Date.now()): Receipt {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError("Expected an object");
  const data = value as Record<string, unknown>;
  const receipt: Receipt = {
    transactionId: transactionId(data.transactionId),
    payerAccountId: field(data.payerAccountId, ACCOUNT, "payer account"),
    payToAccountId: field(data.payToAccountId, ACCOUNT, "payee account"),
    amountTinybar: field(data.amountTinybar, AMOUNT, "tinybar amount"),
    recordedAt: new Date(now).toISOString(),
  };
  if (data.borrowerName !== undefined)
    receipt.borrowerName = field(data.borrowerName, /^[a-z0-9-]+\.namelien\.eth$/, "borrower name");
  if (receipt.payerAccountId === receipt.payToAccountId) throw new InputError("Payer and payee must differ");
  return receipt;
}

function sameSettlement(a: Receipt, b: Receipt): boolean {
  return (
    a.payerAccountId === b.payerAccountId &&
    a.payToAccountId === b.payToAccountId &&
    a.amountTinybar === b.amountTinybar &&
    a.borrowerName === b.borrowerName
  );
}

export class ReceiptStore {
  private byId = new Map<string, Receipt>();
  constructor(readonly path: string) {}

  async load(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    let raw = "";
    try {
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const receipt = JSON.parse(line) as Receipt;
      this.byId.set(receipt.transactionId, receipt);
    }
  }

  // Idempotent for an identical report; a conflicting report is rejected.
  async add(receipt: Receipt): Promise<{ created: boolean }> {
    const existing = this.byId.get(receipt.transactionId);
    if (existing) {
      if (!sameSettlement(existing, receipt)) throw new InputError("Transaction already reported with different details");
      return { created: false };
    }
    const file = await open(this.path, "a", 0o600);
    try {
      await file.write(`${JSON.stringify(receipt)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    this.byId.set(receipt.transactionId, receipt);
    return { created: true };
  }

  // Receipts paid to this borrower's accounts. A receipt tagged with another
  // borrower's name is excluded, which keeps pooled repayment accounts apart.
  forBorrower(name: string, payees: string[], now = Date.now()): Omit<Receipt, "borrowerName" | "recordedAt">[] {
    const accounts = new Set(payees);
    return [...this.byId.values()]
      .filter(
        (receipt) =>
          accounts.has(receipt.payToAccountId) &&
          (!receipt.borrowerName || receipt.borrowerName === name) &&
          now - Date.parse(receipt.recordedAt) <= WINDOW_MS,
      )
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
      .slice(0, MAX_RECEIPTS)
      .map(({ transactionId, payerAccountId, payToAccountId, amountTinybar }) => ({
        transactionId,
        payerAccountId,
        payToAccountId,
        amountTinybar,
      }));
  }
}
