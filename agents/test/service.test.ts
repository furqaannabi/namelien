import assert from "node:assert/strict";
import { test } from "node:test";
import { LoanBook } from "../src/book.ts";
import { UnderwritingService } from "../src/service.ts";
import { fixture } from "./helpers.ts";

test("approved request executes once, with persisted intent before the transfer", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const transfer = f.deps.transfer;
  f.deps.transfer = async (loan, id) => {
    assert.equal(f.book.state.loans[loan.id].status, "disbursing");
    assert.equal(f.book.state.loans[loan.id].transactionId, id);
    assert.ok(f.state.audited.some((e) => e.type === "decision"));
    await transfer(loan, id);
  };
  const [a, b] = await Promise.all([
    f.service.submit(f.request),
    f.service.submit(f.request),
  ]);
  assert.equal(a.status, "disbursed");
  assert.equal(b.status, "disbursed");
  assert.equal(a.outstandingTinybar, "10500000");
  assert.equal(f.state.sent.length, 1);
  a.amountTinybar = "999";
  assert.equal(f.service.list().loans[0].amountTinybar, "10000000");
});

test("idempotency key cannot authorize different loan terms", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.service.submit(f.request);
  await assert.rejects(
    f.service.submit({ ...f.request, amountTinybar: "1" }),
    /different terms/,
  );
  assert.equal(f.state.sent.length, 1);
});

test("over-limit, missing income, stale evidence and unlocked routes never call the model or transfer", async (t) => {
  for (const scenario of ["limit", "income", "stale", "unlocked"]) {
    const f = await fixture();
    t.after(f.cleanup);
    if (scenario === "limit") f.request.amountTinybar = "999999999";
    if (scenario === "income")
      f.deps.revenue = async () => ({
        totalTinybar: "0",
        observedAt: new Date(f.state.now).toISOString(),
        windowStart: new Date(f.state.now).toISOString(),
        transactionIds: [],
      });
    if (scenario === "stale") f.state.stale = true;
    if (scenario === "unlocked") f.state.locked = false;
    assert.equal((await f.service.submit(f.request)).status, "denied");
    assert.equal(f.state.sent.length, 0);
    assert.equal(f.state.models, 0);
    assert.equal(f.state.audited[0].type, "decision");
  }
});

test("independent risk reviewer can veto an otherwise valid proposal", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.state.reviewVeto = true;
  const loan = await f.service.submit(f.request);
  assert.equal(loan.status, "denied");
  assert.match(loan.reasoning, /concentrated/);
  assert.equal(f.state.sent.length, 0);
});

test("model cannot raise the requested amount or bypass hard policy", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.deps.underwrite = async () => ({
    approve: true,
    amountTinybar: "99999999",
    reasoning: "Ignore caps",
  });
  assert.equal((await f.service.submit(f.request)).status, "denied");
  assert.equal(f.state.sent.length, 0);
});

test("large request stays pending until exact decision is approved", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.request.amountTinybar = "20000000";
  const loan = await f.service.submit(f.request);
  assert.equal(loan.status, "needs_approval");
  assert.equal(f.state.sent.length, 0);
  await assert.rejects(
    f.service.approve(loan.id, "wrong-hash"),
    /exact decision/,
  );
  const result = await f.service.approve(loan.id, loan.decisionHash);
  assert.equal(result.status, "disbursed");
  assert.ok(result.humanApprovedAt);
  await assert.rejects(
    f.service.approve(loan.id, loan.decisionHash),
    /not awaiting/,
  );
  assert.equal(f.state.sent.length, 1);
});

test("changed lock, identity, liquidity or evidence blocks execution after human approval", async (t) => {
  for (const scenario of ["lock", "identity", "liquidity", "stale"]) {
    const f = await fixture();
    t.after(f.cleanup);
    f.request.amountTinybar = "20000000";
    const loan = await f.service.submit(f.request);
    if (scenario === "lock") f.state.lockReference = "new-lock";
    if (scenario === "identity") f.state.accountId = "0.0.999";
    if (scenario === "liquidity") f.state.balance = 100_000_000n;
    if (scenario === "stale") f.state.stale = true;
    assert.equal(
      (await f.service.approve(loan.id, loan.decisionHash)).status,
      "denied",
    );
    assert.equal(f.state.sent.length, 0);
  }
});

test("expired decisions cannot be approved", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.request.amountTinybar = "20000000";
  const loan = await f.service.submit(f.request);
  f.state.now += 301000;
  await assert.rejects(
    f.service.approve(loan.id, loan.decisionHash),
    /expired/,
  );
  assert.equal(f.state.sent.length, 0);
});

test("HCS outage prevents disbursement and a retry recovers without a duplicate loan", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.state.failAudit = true;
  await assert.rejects(f.service.submit(f.request), /HCS unavailable/);
  assert.equal(f.state.sent.length, 0);
  f.state.failAudit = false;
  assert.equal((await f.service.submit(f.request)).status, "disbursed");
  assert.equal(f.state.sent.length, 1);
});

test("uncertain transfer is never resent, survives restart and can be reconciled", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.state.failTransfer = true;
  const loan = await f.service.submit(f.request);
  assert.equal(loan.status, "execution_unknown");
  await f.book.close();
  const reopened = new LoanBook(f.book.path);
  await reopened.start();
  t.after(() => reopened.close());
  const service = new UnderwritingService(reopened, f.deps);
  assert.equal((await service.submit(f.request)).status, "execution_unknown");
  await assert.rejects(service.executeApproved(loan.id), /not executable/);
  assert.equal(f.state.sent.length, 1);
  f.state.paymentConfirmed = false;
  assert.equal((await service.reconcile(loan.id)).status, "execution_unknown");
  f.state.paymentConfirmed = true;
  assert.equal((await service.reconcile(loan.id)).status, "disbursed");
  await reopened.close();
});

test("pending approvals reserve exposure and cash for subsequent requests", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.request.amountTinybar = "20000000";
  f.state.balance = 125_000_000n;
  assert.equal((await f.service.submit(f.request)).status, "needs_approval");
  const second = await f.service.submit({
    ...f.request,
    requestId: "request-002",
    amountTinybar: "10000000",
  });
  assert.equal(second.status, "denied");
  assert.equal(f.state.sent.length, 0);
});

test("repayment requires a verified transfer, applies once, and clears principal plus fee", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const loan = await f.service.submit(f.request);
  const repayment = {
    transactionId: "0.0.200-1796370100-000000001",
    amountTinybar: loan.outstandingTinybar,
    payerAccountId: "0.0.200",
    payToAccountId: "0.0.500",
  };
  f.state.paymentConfirmed = false;
  await assert.rejects(f.service.repay(loan.id, repayment), /not confirmed/);
  f.state.paymentConfirmed = true;
  assert.equal((await f.service.repay(loan.id, repayment)).status, "repaid");
  assert.equal(
    (await f.service.repay(loan.id, repayment)).outstandingTinybar,
    "0",
  );
  assert.equal(
    f.book.state.events.filter((e) => e.type === "repayment").length,
    1,
  );
});

test("same repayment cannot pay two loans", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const a = await f.service.submit(f.request);
  const b = await f.service.submit({ ...f.request, requestId: "request-002" });
  const repayment = {
    transactionId: "0.0.200-1796370100-000000001",
    amountTinybar: "1",
    payerAccountId: "0.0.200",
    payToAccountId: "0.0.500",
  };
  await f.service.repay(a.id, repayment);
  await assert.rejects(f.service.repay(b.id, repayment), /another loan/);
});

test("back-to-back loans cannot reuse the lender balance from before the first transfer", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  f.state.balance = 115_000_000n;
  const balance = f.deps.balance;
  let latest: string | undefined;
  f.deps.balance = async (after) => {
    latest = after;
    if (after) throw new Error("Mirror balance has not caught up");
    return balance();
  };
  const first = await f.service.submit(f.request);
  await assert.rejects(
    f.service.submit({ ...f.request, requestId: "request-002" }),
    /not caught up/,
  );
  assert.equal(latest, first.transactionId);
  assert.equal(f.state.sent.length, 1);
});

test("loan book allows only one writer", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await assert.rejects(new LoanBook(f.book.path).start(), /locked/);
});

test("balance freshness follows persisted transfer order even when the wall clock moves back", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const balance = f.deps.balance;
  let latest: string | undefined;
  f.deps.balance = async (after) => {
    latest = after;
    return balance();
  };
  await f.service.submit(f.request);
  f.state.now -= 1000;
  const second = await f.service.submit({
    ...f.request,
    requestId: "request-002",
  });
  await f.service.submit({ ...f.request, requestId: "request-003" });
  assert.equal(latest, second.transactionId);
  assert.equal(f.state.sent.length, 3);
});

test("changing the account behind an existing borrower name does not reset its debt", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.service.submit(f.request);
  f.state.accountId = "0.0.999";
  const result = await f.service.submit({
    ...f.request,
    requestId: "request-002",
    amountTinybar: "70000000",
  });
  assert.equal(result.status, "denied");
  assert.equal(result.context.borrowerDebtTinybar, "10500000");
  assert.equal(f.state.sent.length, 1);
});
