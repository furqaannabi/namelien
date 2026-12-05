import { createHash, randomUUID } from "node:crypto";
import type { LanguageModelUsage } from "ai";
import {
  amount,
  creditLimit,
  isFresh,
  loanFee,
  parseBorrower,
  parseRequest,
  POLICY,
  riskReasons,
  ServiceError,
  transactionId,
  type Borrower,
  type CreditContext,
  type LoanRequest,
  type PaymentReceipt,
  type Revenue,
} from "./domain.ts";
import {
  type AccountKey,
  type Application,
  APPLICATION_POLICY,
  parseApplication,
  verifyApplication,
} from "./apply.ts";
import {
  type AuditEvent,
  type AuditReference,
  type Loan,
  LoanBook,
} from "./book.ts";

export type Proposal = {
  approve: boolean;
  amountTinybar: string;
  reasoning: string;
  usage?: LanguageModelUsage;
  modelId?: string;
};
export type RiskReview = {
  veto: boolean;
  reasoning: string;
  usage?: LanguageModelUsage;
  modelId?: string;
};
export type Dependencies = {
  lenderAccountId: string;
  borrower(name: string): Promise<unknown>;
  revenue(borrower: Borrower, now: number): Promise<Revenue>;
  balance(afterTransactionId?: string): Promise<string>;
  underwrite(context: CreditContext): Promise<Proposal>;
  review(context: CreditContext, proposal: Proposal): Promise<RiskReview>;
  prepareTransactionId(): string;
  transfer(loan: Loan, transactionId: string): Promise<void>;
  verifyPayment(receipt: PaymentReceipt, after: string): Promise<boolean>;
  audit(event: AuditEvent): Promise<AuditReference>;
  // The borrower account's current key; enables POST /apply.
  accountKey?(accountId: string): Promise<AccountKey>;
  now?: () => number;
};

export class UnderwritingService {
  book: LoanBook;
  deps: Dependencies;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(book: LoanBook, deps: Dependencies) {
    this.book = book;
    this.deps = deps;
  }
  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
  private serialized<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action);
    this.queue = result.catch(() => undefined);
    return result;
  }
  private get(id: string): Loan {
    const loan = Object.hasOwn(this.book.state.loans, id)
      ? this.book.state.loans[id]
      : undefined;
    if (!loan) throw new ServiceError(404, "Loan not found");
    return loan;
  }
  private event(
    loan: Loan,
    type: string,
    details: Record<string, string> = {},
  ): void {
    this.book.state.events.push({
      id: randomUUID(),
      loanId: loan.id,
      type,
      createdAt: new Date(this.now()).toISOString(),
      details: {
        decisionHash: loan.decisionHash,
        status: loan.status,
        ...details,
      },
    });
  }
  async flushAudit(): Promise<void> {
    for (const event of this.book.state.events) {
      if (event.hcs) continue;
      event.hcs = await this.deps.audit(structuredClone(event));
      await this.book.save();
    }
  }
  // A public application must be signed by the account the loan goes to.
  private async authorize(
    application: Application,
    accountId: string,
  ): Promise<void> {
    if (!this.deps.accountKey)
      throw new ServiceError(404, "Applications are not enabled");
    const key = await this.deps.accountKey(accountId);
    if (!verifyApplication(application, key))
      throw new ServiceError(
        401,
        `The signature is not from ${accountId}, the account this name borrows to`,
      );
  }
  private async context(
    request: LoanRequest,
    excludeId?: string,
    application?: Application,
  ): Promise<CreditContext> {
    const borrower = parseBorrower(
      await this.deps.borrower(request.borrowerName),
      request.borrowerName,
    );
    if (
      borrower.accountId === this.deps.lenderAccountId ||
      borrower.repaymentAccountId === this.deps.lenderAccountId ||
      borrower.accountId === borrower.repaymentAccountId
    ) {
      throw new ServiceError(
        502,
        "Borrower, repayment and lender accounts must be distinct",
      );
    }
    // Checked before revenue, the models or HCS, so a stranger costs nothing.
    if (application) await this.authorize(application, borrower.accountId);
    const revenue = await this.deps.revenue(borrower, this.now());
    const lastTransfer = this.book.state.events
      .filter((event) => event.type === "disbursement_intent")
      .at(-1)?.details.transactionId;
    let borrowerDebt = 0n,
      poolDebt = 0n,
      reservedCash = 0n;
    for (const loan of Object.values(this.book.state.loans)) {
      if (
        loan.id === excludeId ||
        ["denied", "repaid", "expired"].includes(loan.status)
      )
        continue;
      const pending = ["approved", "needs_approval"].includes(loan.status);
      if (pending && Date.parse(loan.expiresAt) <= this.now()) continue;
      const debt = BigInt(loan.outstandingTinybar);
      poolDebt += debt;
      if (
        loan.request.borrowerName === request.borrowerName ||
        loan.context.borrower.accountId === borrower.accountId
      )
        borrowerDebt += debt;
      if (pending) reservedCash += BigInt(loan.amountTinybar);
    }
    const balance =
      BigInt(amount(await this.deps.balance(lastTransfer))) - reservedCash;
    return {
      request,
      borrower,
      revenue,
      poolBalanceTinybar: (balance > 0n ? balance : 0n).toString(),
      borrowerDebtTinybar: borrowerDebt.toString(),
      poolDebtTinybar: poolDebt.toString(),
    };
  }

  submit(value: unknown): Promise<Loan> {
    return this.decide(parseRequest(value));
  }

  // POST /apply: no API token, a signature instead. Sending the same request
  // again, signed afresh, returns its current state (and runs an approved loan).
  async apply(value: unknown): Promise<Loan> {
    const application = parseApplication(value, this.now());
    return this.decide(application.request, application);
  }

  private decide(
    request: LoanRequest,
    application?: Application,
  ): Promise<Loan> {
    return this.serialized(async () => {
      if (Object.hasOwn(this.book.state.loans, request.requestId)) {
        const existing = this.get(request.requestId);
        if (application)
          await this.authorize(
            application,
            existing.context.borrower.accountId,
          );
        if (JSON.stringify(existing.request) !== JSON.stringify(request))
          throw new ServiceError(
            409,
            "Request ID already used for different terms",
          );
        await this.flushAudit();
        if (existing.status === "approved") await this.execute(existing);
        return structuredClone(existing);
      }
      if (application) {
        const since = this.now() - APPLICATION_POLICY.cooldownSeconds * 1000;
        if (
          Object.values(this.book.state.loans).some(
            (loan) =>
              loan.request.borrowerName === request.borrowerName &&
              Date.parse(loan.createdAt) > since,
          )
        )
          throw new ServiceError(
            429,
            `One new application per name every ${APPLICATION_POLICY.cooldownSeconds} seconds`,
          );
      }
      const context = await this.context(request, undefined, application);
      let reasons = riskReasons(context, request.amountTinybar, this.now());
      let proposal: Proposal = {
        approve: false,
        amountTinybar: "0",
        reasoning: reasons.join("; "),
      };
      let review: RiskReview = {
        veto: true,
        reasoning: "Hard policy rejected request",
      };
      if (!reasons.length) {
        proposal = await this.deps.underwrite(structuredClone(context));
        amount(proposal.amountTinybar);
        if (
          typeof proposal.approve !== "boolean" ||
          typeof proposal.reasoning !== "string" ||
          !proposal.reasoning.trim()
        )
          throw new ServiceError(502, "Invalid underwriting response");
        reasons = riskReasons(context, proposal.amountTinybar, this.now());
        if (proposal.approve && !reasons.length) {
          review = await this.deps.review(
            structuredClone(context),
            structuredClone(proposal),
          );
          if (
            typeof review.veto !== "boolean" ||
            typeof review.reasoning !== "string" ||
            !review.reasoning.trim()
          )
            throw new ServiceError(502, "Invalid risk review");
        }
      }
      const approved = proposal.approve && !reasons.length && !review.veto;
      const principal = approved ? proposal.amountTinybar : "0";
      const createdAt = new Date(this.now()).toISOString();
      const expiresAt = new Date(
        this.now() + POLICY.decisionTtlSeconds * 1000,
      ).toISOString();
      const status = approved
        ? BigInt(principal) > POLICY.humanApprovalAboveTinybar
          ? "needs_approval"
          : "approved"
        : "denied";
      const reasoning = [
        proposal.reasoning.slice(0, 500),
        review.reasoning.slice(0, 500),
        ...reasons,
      ].join("; ");
      const fee = loanFee(principal);
      const decisionHash = createHash("sha256")
        .update(JSON.stringify({ request, principal, fee, expiresAt, context }))
        .digest("hex");
      const loan: Loan = {
        id: request.requestId,
        request,
        status,
        createdAt,
        expiresAt,
        amountTinybar: principal,
        feeTinybar: fee,
        outstandingTinybar: (BigInt(principal) + BigInt(fee)).toString(),
        creditLimitTinybar: creditLimit(context).toString(),
        reasoning,
        decisionHash,
        context,
        modelUsage: proposal.usage
          ? {
              modelId: proposal.modelId,
              underwriter: proposal.usage,
              reviewer: review.usage,
            }
          : undefined,
        application: application && {
          expiresAt: application.expiresAt,
          signature: application.signature,
        },
      };
      this.book.state.loans[loan.id] = loan;
      this.event(loan, "decision", {
        borrowerName: request.borrowerName,
        // With these, the HCS topic alone rebuilds the loan book (src/hcsbook.ts).
        accountId: context.borrower.accountId,
        repaymentAccountId: context.borrower.repaymentAccountId,
        amountTinybar: principal,
        feeTinybar: fee,
        outstandingTinybar: loan.outstandingTinybar,
        creditLimitTinybar: loan.creditLimitTinybar,
        revenueTinybar: context.revenue.totalTinybar,
        evidenceHash: createHash("sha256")
          .update(JSON.stringify(context.revenue))
          .digest("hex"),
        reasoning: reasoning.slice(0, 500),
        // Anyone can check on HCS that the borrower's own key asked for this loan.
        ...(application && {
          applicationExpiresAt: application.expiresAt,
          applicationSignature: application.signature,
        }),
      });
      await this.book.save();
      await this.flushAudit();
      if (status === "approved") await this.execute(loan);
      return structuredClone(loan);
    });
  }

  approve(id: string, decisionHash: string): Promise<Loan> {
    return this.serialized(async () => {
      const loan = this.get(id);
      if (decisionHash !== loan.decisionHash)
        throw new ServiceError(
          409,
          "Approval does not match the exact decision",
        );
      if (loan.status !== "needs_approval")
        throw new ServiceError(409, "Loan is not awaiting approval");
      if (Date.parse(loan.expiresAt) <= this.now())
        throw new ServiceError(409, "Decision expired; submit a new request");
      loan.humanApprovedAt = new Date(this.now()).toISOString();
      loan.status = "approved";
      this.event(loan, "human_approval");
      await this.book.save();
      await this.flushAudit();
      await this.execute(loan);
      return structuredClone(loan);
    });
  }

  executeApproved(id: string): Promise<Loan> {
    return this.serialized(async () => {
      const loan = this.get(id);
      await this.flushAudit();
      if (loan.status !== "approved")
        throw new ServiceError(409, "Loan is not executable");
      await this.execute(loan);
      return structuredClone(loan);
    });
  }

  private async execute(loan: Loan): Promise<void> {
    if (Date.parse(loan.expiresAt) <= this.now()) {
      loan.status = "expired";
      loan.outstandingTinybar = "0";
      this.event(loan, "expired");
      await this.book.save();
      await this.flushAudit();
      return;
    }
    const fresh = await this.context(loan.request, loan.id);
    const reasons = riskReasons(fresh, loan.amountTinybar, this.now());
    if (
      fresh.borrower.accountId !== loan.context.borrower.accountId ||
      fresh.borrower.repaymentAccountId !==
        loan.context.borrower.repaymentAccountId ||
      fresh.borrower.lockReference !== loan.context.borrower.lockReference
    )
      reasons.push("Payment lock or borrower identity changed since decision");
    if (
      BigInt(loan.amountTinybar) > POLICY.humanApprovalAboveTinybar &&
      !loan.humanApprovedAt
    )
      reasons.push("Human approval required");
    if (!isFresh(fresh.revenue.observedAt, this.now()))
      reasons.push("Evidence expired during verification");
    if (reasons.length) {
      loan.status = "denied";
      loan.outstandingTinybar = "0";
      loan.reasoning = reasons.join("; ");
      this.event(loan, "execution_blocked", { reasoning: loan.reasoning });
      await this.book.save();
      await this.flushAudit();
      return;
    }
    const txId = transactionId(this.deps.prepareTransactionId());
    loan.transactionId = txId;
    loan.status = "disbursing";
    loan.disbursementStartedAt = new Date(this.now()).toISOString();
    this.event(loan, "disbursement_intent", {
      transactionId: txId,
      amountTinybar: loan.amountTinybar,
    });
    // Persist before broadcast: a crash or timeout must never create a second transfer.
    await this.book.save();
    try {
      await this.deps.transfer(structuredClone(loan), txId);
      loan.status = "disbursed";
    } catch {
      loan.status = "execution_unknown";
    }
    this.event(loan, loan.status, { transactionId: txId });
    await this.book.save();
    await this.flushAudit();
  }

  reconcile(id: string): Promise<Loan> {
    return this.serialized(async () => {
      const loan = this.get(id);
      if (
        !["disbursing", "execution_unknown"].includes(loan.status) ||
        !loan.transactionId
      )
        throw new ServiceError(409, "Loan does not need reconciliation");
      const settled = await this.deps.verifyPayment(
        {
          transactionId: loan.transactionId,
          payerAccountId: this.deps.lenderAccountId,
          payToAccountId: loan.context.borrower.accountId,
          amountTinybar: loan.amountTinybar,
        },
        loan.createdAt,
      );
      if (settled) {
        loan.status = "disbursed";
        this.event(loan, "disbursed", { transactionId: loan.transactionId });
        await this.book.save();
      }
      await this.flushAudit();
      return structuredClone(loan);
    });
  }

  repay(
    id: string,
    value: Pick<PaymentReceipt, "transactionId" | "amountTinybar">,
  ): Promise<Loan> {
    return this.serialized(async () => {
      const loan = this.get(id);
      const receipt: PaymentReceipt = {
        transactionId: transactionId(value.transactionId),
        amountTinybar: amount(value.amountTinybar),
        payerAccountId: loan.context.borrower.repaymentAccountId,
        payToAccountId: this.deps.lenderAccountId,
      };
      const used = this.book.state.repayments[receipt.transactionId];
      if (used) {
        if (used !== id)
          throw new ServiceError(
            409,
            "Repayment already assigned to another loan",
          );
        await this.flushAudit();
        return structuredClone(loan);
      }
      if (loan.status !== "disbursed" || BigInt(receipt.amountTinybar) <= 0n)
        throw new ServiceError(409, "Loan cannot accept this repayment");
      if (
        !(await this.deps.verifyPayment(receipt, loan.disbursementStartedAt!))
      )
        throw new ServiceError(422, "Repayment transfer is not confirmed");
      const outstanding =
        BigInt(loan.outstandingTinybar) - BigInt(receipt.amountTinybar);
      loan.outstandingTinybar = (
        outstanding > 0n ? outstanding : 0n
      ).toString();
      if (outstanding <= 0n) loan.status = "repaid";
      this.book.state.repayments[receipt.transactionId] = id;
      this.event(loan, "repayment", {
        transactionId: receipt.transactionId,
        amountTinybar: receipt.amountTinybar,
        outstandingTinybar: loan.outstandingTinybar,
      });
      await this.book.save();
      await this.flushAudit();
      return structuredClone(loan);
    });
  }

  list(): { loans: Loan[]; events: AuditEvent[] } {
    return structuredClone({
      loans: Object.values(this.book.state.loans),
      events: this.book.state.events,
    });
  }
}
