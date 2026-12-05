import {
  type AuditEvent,
  type Borrower,
  type Loan,
  applicationSource,
  awaitingApproval,
  creditLimitTinybar,
  decisionReasons,
  formatHbar,
  hashscanTransaction,
  limitBreakdown,
  loanHistory,
  loanTimeline,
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

test("signed borrower applications remain distinct from operator requests, even after expiry", () => {
  const operator = loan("loan-0001", "repaid");
  assert.equal(applicationSource(operator), "Submitted by an operator (borrower signature not recorded)");
  assert.equal(
    applicationSource({ ...operator, application: { expiresAt: "2026-12-04T09:05:00Z", signature: "ab".repeat(64) } }),
    "Applied by the borrower (signed)",
  );
  assert.equal(
    applicationSource({ ...operator, application: { expiresAt: "2026-12-04T09:05:00Z", signature: "" } }),
    "Submitted by an operator (borrower signature not recorded)",
  );
});

test("formats tinybar as HBAR without floats", () => {
  assert.equal(formatHbar(5_250_000n), "0.0525");
  assert.equal(formatHbar("500000000"), "5");
  assert.equal(formatHbar(0n), "0");
  assert.equal(formatHbar("123456789012345678"), "1234567890.12345678");
});

test("principal limit allows for the fee inside the debt ceiling", () => {
  assert.equal(creditLimitTinybar(bob), 19_047_619n);
  const rich = { ...bob, receipts: [{ ...bob.receipts[0], amountTinybar: "90000000" }] };
  assert.equal(creditLimitTinybar(rich), 95_238_095n);
});

test("available credit includes current debt and pending approvals, excluding expired unsent decisions", () => {
  const pending = loan("loan-0001", "needs_approval");
  assert.equal(creditLimitTinybar(bob, [pending], NOW), 14_047_619n);
  assert.equal(creditLimitTinybar(bob, [{ ...pending, expiresAt: new Date(NOW - 1).toISOString() }], NOW), 19_047_619n);
  assert.equal(creditLimitTinybar(bob, [loan("loan-0002", "disbursed")], NOW), 14_047_619n);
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
  assert.equal(loanHistory([stale], "all", NOW)[0].status, "expired");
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
  assert.equal(
    releaseReady(
      "bob.namelien.eth",
      [repaid, loan("loan-0002", "needs_approval", { expiresAt: new Date(NOW - 1).toISOString() })],
      [onHcs],
      NOW,
    ),
    true,
  );
  assert.equal(
    releaseReady(
      "bob.namelien.eth",
      [repaid, loan("loan-0002", "execution_unknown", { outstandingTinybar: "0" })],
      [onHcs],
      NOW,
    ),
    false,
  );
});

test("links", () => {
  assert.equal(
    hashscanTransaction("0.0.5@1796371740.352750043"),
    "https://hashscan.io/testnet/transaction/0.0.5-1796371740-352750043",
  );
  assert.equal(lockTransactionUrl(bob.lockReference), `https://sepolia.etherscan.io/tx/0x${"1f".repeat(32)}`);
  assert.equal(lockTransactionUrl(""), undefined);
});

test("splits the joined reasoning into each agent's words and the policy checks", () => {
  // Approved: underwriter; risk agent.
  assert.deepEqual(
    decisionReasons(loan("a", "disbursed", { reasoning: "Income covers it; cap at 0.1; No concerns." })),
    {
      underwriter: "Income covers it; cap at 0.1",
      risk: "No concerns.",
      policy: [],
    },
  );
  // Underwriter declined, so the risk agent was never asked.
  assert.deepEqual(decisionReasons(loan("b", "denied", { reasoning: "Too new.; Hard policy rejected request" })), {
    underwriter: "Too new.",
    policy: [],
  });
  // Policy stopped it before either agent ran.
  const blocked = "ENS payment routing is not locked; Hard policy rejected request; ENS payment routing is not locked";
  assert.deepEqual(decisionReasons(loan("c", "denied", { reasoning: blocked })), {
    underwriter: undefined,
    policy: ["ENS payment routing is not locked"],
  });
  // Separate fields win over splitting.
  assert.deepEqual(
    decisionReasons(
      loan("d", "denied", { reasoning: "x; y", underwriterReasoning: "U; with a semicolon", riskReasoning: "R" }),
    ),
    { underwriter: "U; with a semicolon", risk: "R", policy: [] },
  );
  // Blocked at send time: the agents' words come back from the HCS decision event.
  const events: AuditEvent[] = [
    {
      id: "1",
      loanId: "e",
      type: "decision",
      createdAt: "2026-12-04T09:00:00Z",
      details: { reasoning: "Fine.; Agreed." },
    },
  ];
  assert.deepEqual(decisionReasons(loan("e", "denied", { reasoning: "ENS payment routing is not locked" }), events), {
    underwriter: "Fine.",
    risk: "Agreed.",
    policy: ["ENS payment routing is not locked"],
  });
});

test("shows which cap set the credit limit", () => {
  const context = {
    borrower: bob,
    revenue: { observedAt: "", windowStart: "", totalTinybar: "10000000", transactionIds: ["t"] },
    poolBalanceTinybar: "1000000000",
    borrowerDebtTinybar: "0",
    poolDebtTinybar: "0",
  };
  // 2 × 0.1 HBAR = 0.2, after the 5% fee 0.19047619.
  const income = limitBreakdown(context);
  assert.equal(income.binding, "income");
  assert.equal(formatHbar(income.limit), "0.19047619");
  // Lots of income: the 1 HBAR borrower cap binds.
  assert.equal(
    limitBreakdown({ ...context, revenue: { ...context.revenue, totalTinybar: "900000000" } }).binding,
    "borrower",
  );
  // Almost no cash: cash binds, and the limit never goes below zero.
  const dry = limitBreakdown({ ...context, poolBalanceTinybar: "50000000" });
  assert.equal(dry.binding, "cash");
  assert.equal(dry.limit, 0n);
});

test("orders a loan's events and labels them", () => {
  const events: AuditEvent[] = [
    { id: "2", loanId: "a", type: "disbursed", createdAt: "2026-12-04T09:02:00Z", details: {} },
    { id: "1", loanId: "a", type: "decision", createdAt: "2026-12-04T09:00:00Z", details: {} },
    { id: "3", loanId: "b", type: "decision", createdAt: "2026-12-04T09:01:00Z", details: {} },
  ];
  assert.deepEqual(
    loanTimeline(events, "a").map(event => event.label),
    ["Decided", "Sent"],
  );
});
