/**
 * Pure view logic for the operator dashboard (/dashboard). No I/O here, so it
 * is shared by server pages and tests. Shapes follow agents/README.md: the
 * borrower adapter (ens/) and the underwriting service's GET /loans.
 */

export type Receipt = {
  transactionId: string;
  payerAccountId: string;
  payToAccountId: string;
  amountTinybar: string;
};

export type Borrower = {
  name: string;
  accountId: string;
  repaymentAccountId: string;
  paymentLocked: boolean;
  lockReference: string;
  observedAt: string;
  receipts: Receipt[];
};

export type LoanStatus =
  | "denied"
  | "needs_approval"
  | "approved"
  | "disbursing"
  | "disbursed"
  | "execution_unknown"
  | "repaid"
  | "expired";

export type Loan = {
  id: string;
  request: { requestId: string; borrowerName: string; amountTinybar: string };
  status: LoanStatus;
  createdAt: string;
  expiresAt: string;
  amountTinybar: string;
  feeTinybar: string;
  outstandingTinybar: string;
  creditLimitTinybar: string;
  reasoning: string;
  decisionHash: string;
  transactionId?: string;
  // Persisted by POST /apply only after the borrower's account signature verifies.
  application?: { expiresAt: string; signature: string };
  humanApprovedAt?: string;
  disbursementStartedAt?: string;
  // The evidence the decision was made on. Older loan books may lack it.
  context?: CreditContext;
  modelUsage?: { modelId?: string };
  // Each agent's reasoning on its own, when the underwriter records it.
  underwriterReasoning?: string;
  riskReasoning?: string;
};

export type CreditContext = {
  borrower: Borrower;
  revenue: { observedAt: string; windowStart: string; totalTinybar: string; transactionIds: string[] };
  poolBalanceTinybar: string;
  borrowerDebtTinybar: string;
  poolDebtTinybar: string;
};

export type AuditEvent = {
  id: string;
  loanId: string;
  type: string;
  createdAt: string;
  details: Record<string, string>;
  hcs?: { transactionId: string; sequenceNumber: string };
};

// The underwriter's policy (agents/src/domain.ts POLICY).
export const TINYBAR_PER_HBAR = 100_000_000n;
export const POOL_LIMIT_TINYBAR = 500_000_000n;
export const MAX_BORROWER_DEBT_TINYBAR = 100_000_000n;
export const HUMAN_APPROVAL_ABOVE_TINYBAR = 10_000_000n;
export const FEE_RESERVE_TINYBAR = 100_000_000n;
export const REVENUE_MULTIPLE = 2n;
export const LOAN_FEE_BPS = 500n;

// Statuses whose outstanding amount is still owed or reserved.
const DEBT_STATUSES: ReadonlySet<LoanStatus> = new Set(["approved", "disbursing", "disbursed", "execution_unknown"]);

export const BORROWER_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.namelien\.eth$/;

/** Integer tinybar to an HBAR string without float rounding: 5250000 -> "0.0525". */
export function formatHbar(tinybar: bigint | string): string {
  const value = BigInt(tinybar);
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const fraction = (abs % TINYBAR_PER_HBAR).toString().padStart(8, "0").replace(/0+$/, "");
  return `${sign}${abs / TINYBAR_PER_HBAR}${fraction ? `.${fraction}` : ""}`;
}

export function applicationSource(loan: Loan): string {
  return loan.application?.signature && loan.application.expiresAt
    ? "Applied by the borrower (signed)"
    : "Submitted by an operator (borrower signature not recorded)";
}

export function earnedTinybar(borrower: Borrower): bigint {
  return borrower.receipts.reduce((sum, receipt) => sum + BigInt(receipt.amountTinybar), 0n);
}

function expiredApproval(loan: Loan, now: number): boolean {
  return (
    ["needs_approval", "approved"].includes(loan.status) && !loan.transactionId && Date.parse(loan.expiresAt) <= now
  );
}

/** Principal ceiling after the fee, existing debt and active approval reservations. */
export function creditLimitTinybar(borrower: Borrower, loans: Loan[] = [], now = Date.now()): bigint {
  const limit = earnedTinybar(borrower) * REVENUE_MULTIPLE;
  const debt =
    owedTinybar(loans, borrower.name, now) +
    loans
      .filter(
        loan =>
          loan.request.borrowerName === borrower.name &&
          loan.status === "needs_approval" &&
          !expiredApproval(loan, now),
      )
      .reduce((sum, loan) => sum + BigInt(loan.outstandingTinybar), 0n);
  const remaining = (limit < MAX_BORROWER_DEBT_TINYBAR ? limit : MAX_BORROWER_DEBT_TINYBAR) - debt;
  return remaining > 0n ? (remaining * 10_000n) / (10_000n + LOAN_FEE_BPS) : 0n;
}

export function owedTinybar(loans: Loan[], name?: string, now = Date.now()): bigint {
  return loans
    .filter(
      loan =>
        DEBT_STATUSES.has(loan.status) &&
        !expiredApproval(loan, now) &&
        (name === undefined || loan.request.borrowerName === name),
    )
    .reduce((sum, loan) => sum + BigInt(loan.outstandingTinybar), 0n);
}

export function awaitingApproval(loans: Loan[], now: number): Loan[] {
  return loans
    .filter(loan => loan.status === "needs_approval" && Date.parse(loan.expiresAt) > now)
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

export type HistoryFilter = "all" | "sent" | "declined" | "repaid";

const STATUS_LABEL: Record<LoanStatus, string> = {
  denied: "Declined",
  needs_approval: "Waiting for approval",
  approved: "Sending",
  disbursing: "Sending",
  disbursed: "Sent",
  execution_unknown: "Outcome unknown",
  repaid: "Repaid",
  expired: "Expired",
};

export function statusLabel(status: LoanStatus): string {
  return STATUS_LABEL[status];
}

export function loanHistory(loans: Loan[], filter: HistoryFilter, now: number): Loan[] {
  const waiting = new Set(awaitingApproval(loans, now).map(loan => loan.id));
  const matches: Record<HistoryFilter, (loan: Loan) => boolean> = {
    all: () => true,
    sent: loan => loan.status === "disbursed",
    declined: loan => loan.status === "denied",
    repaid: loan => loan.status === "repaid",
  };
  return loans
    .map(loan => (expiredApproval(loan, now) ? { ...loan, status: "expired" as const } : loan))
    .filter(loan => !waiting.has(loan.id) && matches[filter](loan))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The newest event of a loan that reached HCS. */
export function latestAudit(events: AuditEvent[], loanId: string): AuditEvent | undefined {
  return events.filter(event => event.loanId === loanId && event.hcs).at(-1);
}

/**
 * The ENS route may be released only after the loan is repaid and the
 * repayment is on HCS (agents/README.md, "Apurva: dashboard and ENS release"),
 * and only when nothing else is owed under the name.
 */
export function releaseReady(name: string, loans: Loan[], events: AuditEvent[], now = Date.now()): boolean {
  const own = loans.filter(loan => loan.request.borrowerName === name && !expiredApproval(loan, now));
  if (
    owedTinybar(own, name, now) > 0n ||
    own.some(loan =>
      ["needs_approval", "approved", "disbursing", "disbursed", "execution_unknown"].includes(loan.status),
    )
  )
    return false;
  return own.some(
    loan =>
      loan.status === "repaid" &&
      events.some(event => event.loanId === loan.id && event.type === "repayment" && event.hcs),
  );
}

/** SDK (`0.0.1@123.456`) or mirror (`0.0.1-123-456`) id to a HashScan link. */
export function hashscanTransaction(transactionId: string): string {
  const mirror = transactionId.replace(/^(0\.0\.\d+)@(\d+)\.(\d+)$/, "$1-$2-$3");
  return `https://hashscan.io/testnet/transaction/${encodeURIComponent(mirror)}`;
}

/** `sepolia:0x…` lock reference to an Etherscan link, or undefined. */
export function lockTransactionUrl(lockReference: string): string | undefined {
  const match = /^sepolia:(0x[0-9a-fA-F]{64})$/.exec(lockReference);
  return match ? `https://sepolia.etherscan.io/tx/${match[1]}` : undefined;
}

export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 6)}…${hash.slice(-4)}` : hash;
}

export function label(name: string): string {
  return name.replace(/\.namelien\.eth$/, "");
}

// The underwriter's hard policy checks (agents/src/domain.ts riskReasons).
const POLICY_REASONS: ReadonlySet<string> = new Set([
  "ENS payment routing is not locked",
  "Evidence is stale or future-dated",
  "No verified customer revenue",
  "Requested amount exceeds available credit",
  "Proposed amount is outside lending limits",
]);
// The risk review recorded when the risk agent was never asked.
const NO_REVIEW = "Hard policy rejected request";

export type DecisionReasons = {
  /** The underwriter agent's own words; undefined when policy stopped it before it ran. */
  underwriter?: string;
  /** The risk agent's own words; undefined when it was not asked. */
  risk?: string;
  /** Hard policy checks that failed. */
  policy: string[];
};

/**
 * Splits a loan's reasoning into the underwriter's, the risk agent's and the
 * failed policy checks. The underwriter stores them joined as
 * `underwriter; risk; ...policy`, so prefer separate fields when it sends them.
 */
export function decisionReasons(loan: Loan, events: AuditEvent[] = []): DecisionReasons {
  const parts = (text: string) => text.split("; ").filter(part => part.trim());
  let all = parts(loan.reasoning);
  // A send blocked at the last check overwrites the reasoning with the policy
  // reasons alone; the decision on HCS still holds the agents' words.
  const decided = events.find(event => event.loanId === loan.id && event.type === "decision")?.details.reasoning;
  if (decided && all.every(part => POLICY_REASONS.has(part))) all = [...parts(decided), ...all];
  const policy = [...new Set(all.filter(part => POLICY_REASONS.has(part)))];
  if (loan.underwriterReasoning !== undefined || loan.riskReasoning !== undefined)
    return {
      underwriter: loan.underwriterReasoning?.trim() || undefined,
      risk: loan.riskReasoning && loan.riskReasoning !== NO_REVIEW ? loan.riskReasoning : undefined,
      policy,
    };
  const words = all.filter(part => !POLICY_REASONS.has(part));
  const unreviewed = words.indexOf(NO_REVIEW);
  if (unreviewed >= 0) {
    const underwriter = words.slice(0, unreviewed).join("; ");
    return { underwriter: underwriter || undefined, policy };
  }
  if (words.length < 2) return { underwriter: words[0], policy };
  return { underwriter: words.slice(0, -1).join("; "), risk: words.at(-1), policy };
}

export type LimitCap = { key: "income" | "borrower" | "pool" | "cash"; label: string; tinybar: bigint };

/**
 * The underwriter's credit limit at decision time, cap by cap
 * (agents/src/domain.ts creditLimit). `binding` is the cap that set it.
 */
export function limitBreakdown(context: CreditContext): { caps: LimitCap[]; limit: bigint; binding: LimitCap["key"] } {
  const afterFee = (debt: bigint) => (debt * 10_000n) / (10_000n + LOAN_FEE_BPS);
  const borrowerDebt = BigInt(context.borrowerDebtTinybar);
  const caps: LimitCap[] = [
    {
      key: "income",
      label: `${REVENUE_MULTIPLE}× the week's income, less what it owes, less the fee`,
      tinybar: afterFee(BigInt(context.revenue.totalTinybar) * REVENUE_MULTIPLE - borrowerDebt),
    },
    {
      key: "borrower",
      label: `${formatHbar(MAX_BORROWER_DEBT_TINYBAR)} HBAR per borrower, less what it owes, less the fee`,
      tinybar: afterFee(MAX_BORROWER_DEBT_TINYBAR - borrowerDebt),
    },
    {
      key: "pool",
      label: `${formatHbar(POOL_LIMIT_TINYBAR)} HBAR lent across the pool, less what is out, less the fee`,
      tinybar: afterFee(POOL_LIMIT_TINYBAR - BigInt(context.poolDebtTinybar)),
    },
    {
      key: "cash",
      label: `Cash in the pool, keeping ${formatHbar(FEE_RESERVE_TINYBAR)} HBAR for fees`,
      tinybar: BigInt(context.poolBalanceTinybar) - FEE_RESERVE_TINYBAR,
    },
  ];
  const lowest = caps.reduce((min, cap) => (cap.tinybar < min.tinybar ? cap : min));
  return { caps, limit: lowest.tinybar > 0n ? lowest.tinybar : 0n, binding: lowest.key };
}

const EVENT_LABEL: Record<string, string> = {
  decision: "Decided",
  human_approval: "Approved by a person",
  expired: "Approval expired",
  execution_blocked: "Blocked before sending",
  disbursement_intent: "Sending",
  disbursed: "Sent",
  repayment: "Repayment received",
};

/** A loan's audit events, oldest first, with a plain label each. */
export function loanTimeline(events: AuditEvent[], loanId: string): Array<AuditEvent & { label: string }> {
  return events
    .filter(event => event.loanId === loanId)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map(event => ({ ...event, label: EVENT_LABEL[event.type] ?? event.type.replace(/_/g, " ") }));
}
