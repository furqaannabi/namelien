import {
  type AuditEvent,
  type Borrower,
  type Loan,
  awaitingApproval,
  creditLimitTinybar,
  formatHbar,
  hashscanTransaction,
  loanHistory,
  lockTransactionUrl,
  owedTinybar,
  releaseReady,
} from "./dashboard";
import assert from "node:assert/strict";
import { test } from "node:test";

const NOW = Date.parse("2026-12-04T10:00:00Z");

function loan(id: string, status: Loan["status"], extra: Partial<Loan> = {}): Loan {
  return {
    id,
    request: { requestId: id, borrowerName: "bob.namelien.eth", amountTinybar: "5000000" },
    status,
    createdAt: "2026-12-04T09:00:00Z",
    expiresAt: "2026-12-04T10:05:00Z",
    amountTinybar: "5000000",
    feeTinybar: "250000",
    outstandingTinybar: "5250000",
    creditLimitTinybar: "20000000",
    reasoning: "Within limit.",
    decisionHash: "a".repeat(64),
    ...extra,
  };
}

const bob: Borrower = {
  name: "bob.namelien.eth",
  accountId: "0.0.11724604",
  repaymentAccountId: "0.0.11724603",
  paymentLocked: true,
  lockReference: `sepolia:0x${"1f".repeat(32)}`,
  observedAt: "2026-12-04T10:00:00Z",
  receipts: [
    {
      transactionId: "0.0.11724601-1796371740-352750043",
      payerAccountId: "0.0.11724605",
      payToAccountId: "0.0.11724603",
      amountTinybar: "10000000",
    },
  ],
};

test("formats tinybar as HBAR without floats", () => {
  assert.equal(formatHbar(5_250_000n), "0.0525");
  assert.equal(formatHbar("500000000"), "5");
  assert.equal(formatHbar(0n), "0");
  assert.equal(formatHbar("123456789012345678"), "1234567890.12345678");
});

test("credit limit is twice revenue, capped at 1 HBAR", () => {
  assert.equal(creditLimitTinybar(bob), 20_000_000n);
  const rich = { ...bob, receipts: [{ ...bob.receipts[0], amountTinybar: "90000000" }] };
  assert.equal(creditLimitTinybar(rich), 100_000_000n);
});

test("only open loans count as owed", () => {
  const loans = [loan("loan-0001", "disbursed"), loan("loan-0002", "denied"), loan("loan-0003", "repaid")];
  assert.equal(owedTinybar(loans, "bob.namelien.eth"), 5_250_000n);
  assert.equal(owedTinybar(loans, "alice.namelien.eth"), 0n);
});

test("expired approvals leave the queue and show in history", () => {
  const live = loan("loan-0001", "needs_approval");
  const stale = loan("loan-0002", "needs_approval", { expiresAt: "2026-12-04T09:55:00Z" });
  assert.deepEqual(
    awaitingApproval([live, stale], NOW).map(l => l.id),
    ["loan-0001"],
  );
  assert.deepEqual(
    loanHistory([live, stale], "all", NOW).map(l => l.id),
    ["loan-0002"],
  );
});

test("release needs repayment recorded on HCS and nothing else owed", () => {
  const repaid = loan("loan-0001", "repaid");
  const onHcs: AuditEvent = {
    id: "e1",
    loanId: "loan-0001",
    type: "repayment",
    createdAt: "2026-12-04T09:30:00Z",
    details: {},
    hcs: { transactionId: "0.0.1@1.2", sequenceNumber: "7" },
  };
  assert.equal(releaseReady("bob.namelien.eth", [repaid], []), false);
  assert.equal(releaseReady("bob.namelien.eth", [repaid], [{ ...onHcs, hcs: undefined }]), false);
  assert.equal(releaseReady("bob.namelien.eth", [repaid], [onHcs]), true);
  assert.equal(releaseReady("bob.namelien.eth", [repaid, loan("loan-0002", "disbursed")], [onHcs]), false);
});

test("links", () => {
  assert.equal(
    hashscanTransaction("0.0.5@1796371740.352750043"),
    "https://hashscan.io/testnet/transaction/0.0.5-1796371740-352750043",
  );
  assert.equal(lockTransactionUrl(bob.lockReference), `https://sepolia.etherscan.io/tx/0x${"1f".repeat(32)}`);
  assert.equal(lockTransactionUrl(""), undefined);
});
