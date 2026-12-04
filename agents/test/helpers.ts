import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoanBook, type AuditEvent, type Loan } from "../src/book.ts";
import { type Borrower, type LoanRequest, POLICY } from "../src/domain.ts";
import { UnderwritingService, type Dependencies } from "../src/service.ts";

export async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "namelien-test-"));
  const book = new LoanBook(join(dir, "book.json"));
  await book.start();
  const state = {
    now: Date.parse("2026-12-04T08:00:00Z"),
    balance: 1_000_000_000n,
    sent: [] as Loan[],
    audited: [] as AuditEvent[],
    models: 0,
    reviewVeto: false,
    failTransfer: false,
    failAudit: false,
    paymentConfirmed: true,
    locked: true,
    lockReference: "sepolia:lock-123",
    accountId: "0.0.100",
    stale: false,
  };
  const deps: Dependencies = {
    lenderAccountId: "0.0.500",
    now: () => state.now,
    borrower: async (name) =>
      ({
        name,
        accountId: state.accountId,
        repaymentAccountId: "0.0.200",
        paymentLocked: state.locked,
        lockReference: state.lockReference,
        observedAt: new Date(
          state.now - (state.stale ? 121000 : 0),
        ).toISOString(),
        receipts: [],
      }) satisfies Borrower,
    revenue: async () => ({
      totalTinybar: "40000000",
      observedAt: new Date(state.now).toISOString(),
      windowStart: new Date(
        state.now - POLICY.revenueWindowSeconds * 1000,
      ).toISOString(),
      transactionIds: ["0.0.900-1796370000-000000001"],
    }),
    balance: async () => state.balance.toString(),
    underwrite: async (c) => {
      state.models++;
      return {
        approve: true,
        amountTinybar: c.request.amountTinybar,
        reasoning: "Consistent verified customer revenue supports this amount.",
      };
    },
    review: async () => ({
      veto: state.reviewVeto,
      reasoning: state.reviewVeto
        ? "Revenue is concentrated."
        : "Within policy and repayment route is locked.",
    }),
    prepareTransactionId: () =>
      `0.0.500-1796370000-${String(state.sent.length + 1).padStart(9, "0")}`,
    transfer: async (loan) => {
      state.sent.push(loan);
      if (state.failTransfer) throw new Error("Receipt timed out");
      state.balance -= BigInt(loan.amountTinybar);
    },
    verifyPayment: async () => state.paymentConfirmed,
    audit: async (event) => {
      if (state.failAudit) throw new Error("HCS unavailable");
      state.audited.push(event);
      return {
        transactionId: `hcs-${state.audited.length}`,
        sequenceNumber: String(state.audited.length),
      };
    },
  };
  const service = new UnderwritingService(book, deps);
  const request: LoanRequest = {
    requestId: "request-001",
    borrowerName: "bob.namelien.eth",
    amountTinybar: "10000000",
  };
  return {
    dir,
    book,
    state,
    deps,
    service,
    request,
    cleanup: async () => {
      await book.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
