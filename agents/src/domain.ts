export type LoanRequest = {
  requestId: string;
  borrowerName: string;
  amountTinybar: string;
};

export type PaymentReceipt = {
  transactionId: string;
  payerAccountId: string;
  payToAccountId: string;
  amountTinybar: string;
};

// Supplied by the authenticated ENS/x402 adapter, never by a loan applicant.
export type Borrower = {
  name: string;
  accountId: string;
  repaymentAccountId: string;
  paymentLocked: boolean;
  lockReference: string;
  observedAt: string;
  receipts: PaymentReceipt[];
};

export type Revenue = {
  observedAt: string;
  windowStart: string;
  totalTinybar: string;
  transactionIds: string[];
};

export type CreditContext = {
  request: LoanRequest;
  borrower: Borrower;
  revenue: Revenue;
  poolBalanceTinybar: string;
  borrowerDebtTinybar: string;
  poolDebtTinybar: string;
};

export const POLICY = Object.freeze({
  revenueWindowSeconds: 7 * 24 * 60 * 60,
  evidenceMaxAgeSeconds: 120,
  decisionTtlSeconds: 300,
  revenueMultiple: 2n,
  maxBorrowerDebtTinybar: 100_000_000n,
  maxPoolDebtTinybar: 500_000_000n,
  feeReserveTinybar: 100_000_000n,
  humanApprovalAboveTinybar: 10_000_000n,
  loanFeeBps: 500n,
});

export class ServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ServiceError(400, "Expected an object");
  return value as Record<string, unknown>;
}

export function text(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== "string" || !pattern.test(value))
    throw new ServiceError(400, `Invalid ${label}`);
  return value;
}

export function amount(value: unknown): string {
  return text(value, /^(0|[1-9]\d{0,18})$/, "tinybar amount");
}

export function account(value: unknown): string {
  return text(value, /^0\.0\.[1-9]\d{0,18}$/, "Hedera account ID");
}

export function timestamp(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)))
    throw new ServiceError(400, "Invalid timestamp");
  return new Date(value).toISOString();
}

export function transactionId(value: unknown): string {
  const id = text(
    value,
    /^0\.0\.[1-9]\d{0,18}[-@]\d{1,12}[-.]\d{1,9}$/,
    "transaction ID",
  );
  const match = /^(0\.0\.\d+)[-@](\d+)[-.](\d+)$/.exec(id)!;
  const nanos = id.includes("@")
    ? match[3].padEnd(9, "0")
    : match[3].padStart(9, "0");
  return `${match[1]}-${match[2]}-${nanos}`;
}

export function parseRequest(value: unknown): LoanRequest {
  const data = object(value);
  const request = {
    requestId: text(
      data.requestId,
      /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,79}$/,
      "request ID",
    ),
    borrowerName: text(
      data.borrowerName,
      /^(?=.{1,253}$)[a-z0-9]+(?:[-.][a-z0-9]+)*\.eth$/,
      "ENS name",
    ),
    amountTinybar: amount(data.amountTinybar),
  };
  if (BigInt(request.amountTinybar) === 0n)
    throw new ServiceError(400, "Loan amount must be positive");
  return request;
}

export function parseBorrower(value: unknown, expectedName: string): Borrower {
  const data = object(value);
  if (
    data.name !== expectedName ||
    typeof data.paymentLocked !== "boolean" ||
    !Array.isArray(data.receipts)
  ) {
    throw new ServiceError(502, "Invalid borrower adapter response");
  }
  if (data.receipts.length > 1000)
    throw new ServiceError(502, "Too many receipt references");
  return {
    name: expectedName,
    accountId: account(data.accountId),
    repaymentAccountId: account(data.repaymentAccountId),
    paymentLocked: data.paymentLocked,
    lockReference: text(
      data.lockReference,
      data.paymentLocked ? /^[^\r\n]{1,256}$/ : /^[^\r\n]{0,256}$/,
      "payment-lock reference",
    ),
    observedAt: timestamp(data.observedAt),
    receipts: data.receipts.map((value) => {
      const receipt = object(value);
      return {
        transactionId: transactionId(receipt.transactionId),
        payerAccountId: account(receipt.payerAccountId),
        payToAccountId: account(receipt.payToAccountId),
        amountTinybar: amount(receipt.amountTinybar),
      };
    }),
  };
}

export function isFresh(value: string, now: number): boolean {
  const age = now - Date.parse(value);
  return age >= 0 && age <= POLICY.evidenceMaxAgeSeconds * 1000;
}

export function creditLimit(context: CreditContext): bigint {
  const feeBps = 10_000n + POLICY.loanFeeBps;
  const remainingDebt = [
    BigInt(context.revenue.totalTinybar) * POLICY.revenueMultiple -
      BigInt(context.borrowerDebtTinybar),
    POLICY.maxBorrowerDebtTinybar - BigInt(context.borrowerDebtTinybar),
    POLICY.maxPoolDebtTinybar - BigInt(context.poolDebtTinybar),
  ].reduce((a, b) => (a < b ? a : b));
  const availableCash =
    BigInt(context.poolBalanceTinybar) - POLICY.feeReserveTinybar;
  const limit = [(remainingDebt * 10_000n) / feeBps, availableCash].reduce(
    (a, b) => (a < b ? a : b),
  );
  return limit > 0n ? limit : 0n;
}

export function riskReasons(
  context: CreditContext,
  proposedTinybar: string,
  now: number,
): string[] {
  const reasons: string[] = [];
  const proposed = BigInt(amount(proposedTinybar));
  if (!context.borrower.paymentLocked)
    reasons.push("ENS payment routing is not locked");
  if (
    !isFresh(context.borrower.observedAt, now) ||
    !isFresh(context.revenue.observedAt, now)
  )
    reasons.push("Evidence is stale or future-dated");
  if (
    !context.revenue.transactionIds.length ||
    BigInt(context.revenue.totalTinybar) === 0n
  )
    reasons.push("No verified customer revenue");
  if (BigInt(context.request.amountTinybar) > creditLimit(context))
    reasons.push("Requested amount exceeds available credit");
  if (
    proposed === 0n ||
    proposed > BigInt(context.request.amountTinybar) ||
    proposed > creditLimit(context)
  )
    reasons.push("Proposed amount is outside lending limits");
  return reasons;
}

export function loanFee(principal: string): string {
  return (
    (BigInt(principal) * POLICY.loanFeeBps + 9_999n) /
    10_000n
  ).toString();
}
