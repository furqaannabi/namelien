import assert from "node:assert/strict";
import { test } from "node:test";
import {
  creditLimit,
  loanFee,
  parseBorrower,
  parseRequest,
  POLICY,
  riskReasons,
  transactionId,
  type CreditContext,
} from "../src/domain.ts";

export const now = Date.parse("2026-12-04T08:00:00Z");
export function context(): CreditContext {
  return {
    request: {
      requestId: "request-123",
      borrowerName: "bob.namelien.eth",
      amountTinybar: "10000000",
    },
    borrower: {
      name: "bob.namelien.eth",
      accountId: "0.0.100",
      repaymentAccountId: "0.0.200",
      paymentLocked: true,
      lockReference: "sepolia:0xabc",
      observedAt: new Date(now).toISOString(),
      receipts: [],
    },
    revenue: {
      observedAt: new Date(now).toISOString(),
      windowStart: new Date(
        now - POLICY.revenueWindowSeconds * 1000,
      ).toISOString(),
      totalTinybar: "20000000",
      transactionIds: ["0.0.300-1796370000-000000001"],
    },
    poolBalanceTinybar: "1000000000",
    borrowerDebtTinybar: "0",
    poolDebtTinybar: "0",
  };
}

test("credit includes accrued fees and cannot exceed cash after the reserve", () => {
  const c = context();
  assert.equal(creditLimit(c), 38_095_238n);
  assert.equal(loanFee("1"), "1");
  c.poolBalanceTinybar = "100000001";
  assert.equal(creditLimit(c), 1n);
  c.poolBalanceTinybar = "1";
  assert.equal(creditLimit(c), 0n);
});

test("existing debt consumes borrower and pool exposure", () => {
  const c = context();
  c.borrowerDebtTinybar = "40000000";
  assert.equal(creditLimit(c), 0n);
  c.borrowerDebtTinybar = "0";
  c.poolDebtTinybar = "500000000";
  assert.equal(creditLimit(c), 0n);
});

test("valid request passes, over-limit, stale and unlocked requests fail", () => {
  const c = context();
  assert.deepEqual(riskReasons(c, "10000000", now), []);
  c.request.amountTinybar = "999999999";
  assert.match(riskReasons(c, "10000000", now).join(), /Requested amount/);
  c.borrower.paymentLocked = false;
  c.revenue.observedAt = new Date(now - 121000).toISOString();
  assert.match(riskReasons(c, "10000000", now).join(), /not locked/);
  assert.match(riskReasons(c, "10000000", now).join(), /stale/);
});

test("rejects invented amounts, future evidence and a missing payment history", () => {
  const c = context();
  assert.match(riskReasons(c, "10000001", now).join(), /Proposed/);
  c.revenue.observedAt = new Date(now + 1).toISOString();
  c.revenue.transactionIds = [];
  assert.equal(riskReasons(c, "1", now).length, 2);
});

test("request boundary rejects floats, negative, noncanonical and oversized amounts", () => {
  for (const value of [1, "1.5", "-1", "01", "1e8", "0", "1".repeat(21)]) {
    assert.throws(() =>
      parseRequest({ ...context().request, amountTinybar: value }),
    );
  }
  assert.deepEqual(parseRequest(context().request), context().request);
  assert.throws(() =>
    parseRequest({ ...context().request, borrowerName: "Bob.eth" }),
  );
  assert.throws(() =>
    parseRequest({ ...context().request, requestId: "__proto__" }),
  );
});

test("normalizes SDK transaction IDs and validates adapter identity", () => {
  assert.equal(
    transactionId("0.0.300@1796370000.1"),
    "0.0.300-1796370000-100000000",
  );
  assert.equal(
    transactionId("0.0.300-1796370000-000000001"),
    "0.0.300-1796370000-000000001",
  );
  assert.throws(() =>
    parseBorrower(
      { ...context().borrower, name: "mallory.eth" },
      "bob.namelien.eth",
    ),
  );
  assert.throws(() =>
    parseBorrower(
      { ...context().borrower, accountId: "0x123" },
      "bob.namelien.eth",
    ),
  );
});
