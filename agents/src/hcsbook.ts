// The loan book on HCS. The underwriting service submits every loan event to
// its decision topic, and only the lender's key can submit there. This module
// rebuilds the book from that topic alone, through the mirror node, and checks
// each disbursement and repayment against the transfer that moved the money.
// Anyone with the topic and lender account IDs can run it; it needs no access
// to the underwriting service or its local book.
import { type AuditEvent } from "./book.ts";
import {
  account,
  object,
  ServiceError,
  type PaymentReceipt,
} from "./domain.ts";
import { type MirrorNode } from "./revenue.ts";

export type Transfer = {
  transactionId: string;
  amountTinybar: string;
  // Whether the mirror node shows exactly this transfer; set by verifyTransfers.
  verified?: boolean;
};
export type BookLoan = {
  id: string;
  borrowerName: string;
  accountId: string;
  repaymentAccountId: string;
  status: string;
  amountTinybar: string;
  feeTinybar: string;
  outstandingTinybar: string;
  decidedAt: string;
  disbursement?: Transfer;
  repayments: Transfer[];
};
export type HcsBook = {
  topicId: string;
  lenderAccountId: string;
  // The topic's submit key is the lender account's key, so no one else wrote these events.
  writtenByLender: boolean;
  events: number;
  // Messages that aren't complete loan events, and events for a loan with no decision.
  unreadable: number;
  orphans: number;
  loans: BookLoan[];
};

type ChunkInfo = {
  number?: unknown;
  total?: unknown;
  initial_transaction_id?: {
    account_id?: unknown;
    transaction_valid_start?: unknown;
    nonce?: unknown;
  };
};
const MAX_PAGES = 100;

function auditEvent(bytes: Buffer): AuditEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  const { v, id, loanId, type, createdAt, details } = value as Record<
    string,
    unknown
  >;
  if (v !== 1 || !details || typeof details !== "object") return undefined;
  if (![id, loanId, type, createdAt].every((s) => typeof s === "string"))
    return undefined;
  if (!Object.values(details).every((s) => typeof s === "string"))
    return undefined;
  return {
    id: id as string,
    loanId: loanId as string,
    type: type as string,
    createdAt: createdAt as string,
    details: details as Record<string, string>,
  };
}

// Loan events in consensus order. An event larger than one HCS chunk arrives
// as several messages; it is reassembled and placed at its last chunk.
export async function topicEvents(
  mirror: MirrorNode,
  topicId: string,
): Promise<{ events: AuditEvent[]; unreadable: number }> {
  const events: AuditEvent[] = [];
  const pending = new Map<
    string,
    { total: number; parts: Map<number, Buffer> }
  >();
  let unreadable = 0;
  const add = (bytes: Buffer) => {
    const event = auditEvent(bytes);
    if (event) events.push(event);
    else unreadable++;
  };
  let next: string | null =
    `/api/v1/topics/${account(topicId)}/messages?limit=100&order=asc`;
  for (let page = 0; next; page++) {
    if (page >= MAX_PAGES)
      throw new ServiceError(502, "Topic history exceeds the page budget");
    const data = await mirror.get(next);
    if (!Array.isArray(data.messages))
      throw new ServiceError(502, "Invalid mirror topic response");
    for (const value of data.messages) {
      const message = object(value);
      const bytes = Buffer.from(String(message.message ?? ""), "base64");
      const info = (message.chunk_info ?? undefined) as ChunkInfo | undefined;
      const total = Number(info?.total ?? 1);
      if (total <= 1) {
        add(bytes);
        continue;
      }
      const start = info?.initial_transaction_id;
      const key = `${start?.account_id}@${start?.transaction_valid_start}#${start?.nonce ?? 0}`;
      const group = pending.get(key) ?? { total, parts: new Map() };
      group.parts.set(Number(info?.number), bytes);
      pending.set(key, group);
      if (group.parts.size < group.total) continue;
      pending.delete(key);
      const parts = Array.from({ length: group.total }, (_, i) =>
        group.parts.get(i + 1),
      );
      if (parts.every((part) => part)) add(Buffer.concat(parts as Buffer[]));
      else unreadable++;
    }
    const links = object(data.links ?? {});
    next = typeof links.next === "string" ? links.next : null;
  }
  return { events, unreadable: unreadable + pending.size };
}

// Replays the events into one record per loan, as the service saw it.
export function foldBook(events: AuditEvent[]): {
  loans: BookLoan[];
  orphans: number;
} {
  const loans = new Map<string, BookLoan>();
  let orphans = 0;
  for (const { loanId, type, createdAt, details } of events) {
    if (type === "decision") {
      loans.set(loanId, {
        id: loanId,
        borrowerName: details.borrowerName ?? "",
        accountId: details.accountId ?? "",
        repaymentAccountId: details.repaymentAccountId ?? "",
        status: details.status ?? type,
        amountTinybar: details.amountTinybar ?? "0",
        feeTinybar: details.feeTinybar ?? "0",
        outstandingTinybar: details.outstandingTinybar ?? "0",
        decidedAt: createdAt,
        repayments: [],
      });
      continue;
    }
    const loan = loans.get(loanId);
    if (!loan) {
      orphans++;
      continue;
    }
    if (details.status) loan.status = details.status;
    if (type === "disbursed" && details.transactionId)
      loan.disbursement = {
        transactionId: details.transactionId,
        amountTinybar: loan.amountTinybar,
      };
    if (
      type === "repayment" &&
      details.transactionId &&
      details.amountTinybar
    ) {
      loan.repayments.push({
        transactionId: details.transactionId,
        amountTinybar: details.amountTinybar,
      });
      if (details.outstandingTinybar)
        loan.outstandingTinybar = details.outstandingTinybar;
    }
  }
  return { loans: [...loans.values()], orphans };
}

// A transaction the mirror has never seen does not match; any other mirror failure throws.
async function matches(
  mirror: MirrorNode,
  receipt: PaymentReceipt,
): Promise<boolean> {
  if (!receipt.payerAccountId || !receipt.payToAccountId) return false;
  try {
    return await mirror.payment(receipt);
  } catch (error) {
    if (error instanceof ServiceError && /\(404\)$/.test(error.message))
      return false;
    throw error;
  }
}

// Disbursements must be lender -> borrower for the principal; repayments
// (sweeps) repayment account -> lender for the reported share.
export async function verifyTransfers(
  mirror: MirrorNode,
  loans: BookLoan[],
  lenderAccountId: string,
): Promise<void> {
  for (const loan of loans) {
    const { disbursement } = loan;
    if (disbursement)
      disbursement.verified = await matches(mirror, {
        ...disbursement,
        payerAccountId: lenderAccountId,
        payToAccountId: loan.accountId,
      });
    for (const repayment of loan.repayments)
      repayment.verified = await matches(mirror, {
        ...repayment,
        payerAccountId: loan.repaymentAccountId,
        payToAccountId: lenderAccountId,
      });
  }
}

export async function writtenOnlyByLender(
  mirror: MirrorNode,
  topicId: string,
  lenderAccountId: string,
): Promise<boolean> {
  const [topic, lender] = await Promise.all([
    mirror.get(`/api/v1/topics/${account(topicId)}`),
    mirror.get(
      `/api/v1/accounts/${account(lenderAccountId)}?transactions=false`,
    ),
  ]);
  const submit = object(topic.submit_key ?? {});
  const key = object(lender.key ?? {});
  return (
    typeof submit.key === "string" &&
    submit.key === key.key &&
    submit._type === key._type
  );
}

export async function readHcsBook(
  mirror: MirrorNode,
  topicId: string,
  lenderAccountId: string,
): Promise<HcsBook> {
  const [writtenByLender, { events, unreadable }] = await Promise.all([
    writtenOnlyByLender(mirror, topicId, lenderAccountId),
    topicEvents(mirror, topicId),
  ]);
  const { loans, orphans } = foldBook(events);
  await verifyTransfers(mirror, loans, lenderAccountId);
  return {
    topicId,
    lenderAccountId,
    writtenByLender,
    events: events.length,
    unreadable,
    orphans,
    loans,
  };
}

// True when every check passed: an auditor can rely on this book.
export function bookHolds(book: HcsBook): boolean {
  return (
    book.writtenByLender &&
    book.unreadable === 0 &&
    book.orphans === 0 &&
    book.loans.every(
      (loan) =>
        loan.disbursement?.verified !== false &&
        loan.repayments.every((repayment) => repayment.verified),
    )
  );
}
