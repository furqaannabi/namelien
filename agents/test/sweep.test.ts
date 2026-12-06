import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Loan } from "../src/book.ts";
import { ServiceError, type PaymentReceipt } from "../src/domain.ts";
import { sdkTransactionId } from "../src/hedera.ts";
import { matchingPayment } from "../src/revenue.ts";
import {
  onboardedAgents,
  onboardedTargets,
  planSweep,
  SWEEP_POLICY,
  Sweeper,
  SweepStore,
  sweepTargets,
  sweepTransfer,
  type Sweep,
  type SweepDeps,
  type SweepState,
} from "../src/sweep.ts";
import { fixture } from "./helpers.ts";

const LENDER = "0.0.500";
const REPAYMENT = "0.0.200";
const BORROWER = "0.0.100";
const reserve = SWEEP_POLICY.reserveTinybar;
const target = {
  repaymentAccountId: REPAYMENT,
  borrowerName: "bob.namelien.eth",
  borrowerAccountId: BORROWER,
  loan: { id: "request-001", outstandingTinybar: "10500000" },
};

// What the mirror node would report: the sweep's own legs plus the network
// fee, which the repayment account pays because it is the transaction payer.
function mirrorRecord(sweep: Sweep, fee = 84_000n) {
  const tx = sweepTransfer(sweep, LENDER);
  const transfers = [...tx.hbarTransfers.keys()].map((id) => ({
    account: id.toString(),
    amount: Number(tx.hbarTransfers.get(id)!.toTinybars().toString()),
  }));
  transfers.push(
    { account: REPAYMENT, amount: -Number(fee) },
    { account: "0.0.3", amount: 4_000 },
    { account: "0.0.98", amount: Number(fee) - 4_000 },
  );
  return {
    transaction_id: sweep.transactionId,
    name: "CRYPTOTRANSFER",
    nonce: 0,
    scheduled: false,
    result: "SUCCESS",
    transfers,
  };
}

test("keeps the lender's share, capped at what the loan still owes, and forwards the rest", () => {
  assert.deepEqual(planSweep(target, String(reserve + 20_000_000n)), {
    repaymentAccountId: REPAYMENT,
    borrowerAccountId: BORROWER,
    loanId: "request-001",
    lenderTinybar: "10000000",
    borrowerTinybar: "10000000",
  });
  const capped = planSweep(target, String(reserve + 30_000_000n))!;
  assert.equal(capped.lenderTinybar, "10500000");
  assert.equal(capped.borrowerTinybar, "19500000");
  const noLoan = planSweep(
    { ...target, loan: undefined },
    String(reserve + 7n * 1_000_000n),
  )!;
  assert.equal(noLoan.loanId, undefined);
  assert.equal(noLoan.lenderTinybar, "0");
  assert.equal(noLoan.borrowerTinybar, "7000000");
  const rounding = planSweep(target, String(reserve + 3n), {
    ...SWEEP_POLICY,
    minSweepTinybar: 1n,
  })!;
  assert.equal(rounding.lenderTinybar, "2");
  assert.equal(planSweep(target, String(reserve + 999_999n)), undefined);
  assert.equal(
    planSweep({ ...target, hold: "uncertain" }, String(reserve * 10n)),
    undefined,
  );
});

test("targets the oldest open loan per repayment account and holds uncertain or shared accounts", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const first = await f.service.submit(f.request);
  const second = await f.service.submit({
    ...f.request,
    requestId: "request-002",
  });
  assert.equal(first.status, "disbursed");
  assert.equal(second.status, "disbursed");
  const loans = f.service.list().loans;
  assert.deepEqual(sweepTargets(loans, LENDER), [
    {
      repaymentAccountId: REPAYMENT,
      borrowerName: "bob.namelien.eth",
      borrowerAccountId: BORROWER,
      loan: { id: "request-001", outstandingTinybar: "10500000" },
    },
  ]);
  const variant = (changes: Partial<Loan>) => [{ ...loans[0], ...changes }];
  assert.equal(
    sweepTargets(variant({ status: "repaid" }), LENDER)[0].loan,
    undefined,
  );
  assert.deepEqual(sweepTargets(variant({ status: "denied" }), LENDER), []);
  assert.match(
    sweepTargets(variant({ status: "execution_unknown" }), LENDER)[0].hold!,
    /unconfirmed/,
  );
  const other = {
    ...loans[1],
    request: { ...loans[1].request, borrowerName: "eve.namelien.eth" },
  };
  assert.match(sweepTargets([loans[0], other], LENDER)[0].hold!, /shared/);
  assert.match(sweepTargets(loans, BORROWER)[0].hold!, /distinct/);
});

test("reads onboarded agents with a name, and targets their repayment accounts only when no loan covers them", () => {
  const state = {
    agents: {
      "02aa": { accountId: "0.0.301", walletCreated: true },
      "02bb": {
        accountId: "0.0.301",
        label: "dora",
        repaymentAccountId: "0.0.300",
        name: "dora.namelien.eth",
      },
      "02cc": {
        accountId: BORROWER,
        repaymentAccountId: REPAYMENT,
        name: "bob.namelien.eth",
      },
    },
    days: {},
  };
  const agents = onboardedAgents(state);
  assert.deepEqual(agents, [
    {
      name: "dora.namelien.eth",
      accountId: "0.0.301",
      repaymentAccountId: "0.0.300",
    },
    {
      name: "bob.namelien.eth",
      accountId: BORROWER,
      repaymentAccountId: REPAYMENT,
    },
  ]);
  assert.deepEqual(onboardedAgents({ days: {} }), []);
  assert.throws(
    () =>
      onboardedAgents({
        agents: { x: { ...state.agents["02bb"], accountId: "0x01" } },
      }),
    /Hedera account ID/,
  );
  // Bob's account already has a loan target, which keeps the loan's rules.
  assert.deepEqual(onboardedTargets(agents, [target], LENDER), [
    {
      repaymentAccountId: "0.0.300",
      borrowerName: "dora.namelien.eth",
      borrowerAccountId: "0.0.301",
    },
  ]);
  const dora = agents[0];
  const eve = { ...dora, name: "eve.namelien.eth", accountId: "0.0.302" };
  assert.match(onboardedTargets([dora, eve], [], LENDER)[0].hold!, /shared/);
  assert.match(onboardedTargets([dora], [], "0.0.301")[0].hold!, /distinct/);
});

test("the repayment account pays the sweep, so the lender's credit matches the reported share exactly", () => {
  const sweep: Sweep = {
    ...planSweep(target, String(reserve + 20_000_000n))!,
    transactionId: `${REPAYMENT}-1796370100-000000001`,
    status: "pending",
    createdAt: "2026-12-04T08:00:00.000Z",
  };
  const tx = sweepTransfer(sweep, LENDER);
  assert.equal(
    tx.transactionId!.toString(),
    sdkTransactionId(sweep.transactionId),
  );
  assert.equal(tx.regenerateTransactionId, false);
  assert.equal(
    tx.hbarTransfers.get(REPAYMENT)!.toTinybars().toString(),
    "-20000000",
  );
  assert.equal(
    tx.hbarTransfers.get(LENDER)!.toTinybars().toString(),
    "10000000",
  );
  assert.equal(
    tx.hbarTransfers.get(BORROWER)!.toTinybars().toString(),
    "10000000",
  );
  const receipt: PaymentReceipt = {
    transactionId: sweep.transactionId,
    payerAccountId: REPAYMENT,
    payToAccountId: LENDER,
    amountTinybar: sweep.lenderTinybar,
  };
  assert.equal(matchingPayment(mirrorRecord(sweep), receipt), true);
  assert.throws(
    () =>
      sweepTransfer(
        { ...sweep, transactionId: `${LENDER}-1796370100-000000001` },
        LENDER,
      ),
    /paid for by its repayment account/,
  );
});

async function harness() {
  const f = await fixture();
  const ledger = new Map([[REPAYMENT, reserve + 30_000_000n]]);
  const executed = new Map<string, Sweep>();
  const saved: SweepState[] = [];
  const store = {
    state: { version: 1, sweeps: {} } as SweepState,
    save: async () => void saved.push(structuredClone(store.state)),
  };
  const io = {
    transfer: "success" as "success" | "failed" | "unknown",
    lookup: "missing" as "success" | "failed" | "missing",
    logs: [] as string[],
    ids: 0,
    mirrorLagMs: 0,
  };
  const settle = (sweep: Sweep) => {
    executed.set(sweep.transactionId, sweep);
    ledger.set(
      sweep.repaymentAccountId,
      (ledger.get(sweep.repaymentAccountId) ?? 0n) -
        BigInt(sweep.lenderTinybar) -
        BigInt(sweep.borrowerTinybar),
    );
  };
  // Repayment verification uses the real mirror matcher on the executed sweep.
  f.deps.verifyPayment = async (receipt) => {
    const sweep = executed.get(receipt.transactionId);
    return sweep !== undefined && matchingPayment(mirrorRecord(sweep), receipt);
  };
  const deps: SweepDeps = {
    lenderAccountId: LENDER,
    now: () => f.state.now,
    log: (line) => void io.logs.push(line),
    loans: async () => f.service.list().loans,
    balance: async (id) => ({
      tinybar: String(ledger.get(id) ?? 0n),
      asOf: f.state.now - io.mirrorLagMs,
    }),
    prepareTransactionId: (payer) =>
      `${payer}-1796370100-${String(++io.ids).padStart(9, "0")}`,
    transfer: async (sweep) => {
      assert.equal(saved.at(-1)!.sweeps[sweep.transactionId].status, "pending");
      if (io.transfer === "unknown") throw new Error("Receipt timed out");
      if (io.transfer === "success") settle(sweep);
      return io.transfer;
    },
    lookup: async (id) => {
      if (io.lookup === "success" && !executed.has(id))
        settle(store.state.sweeps[id]);
      return io.lookup;
    },
    credit: async (sweep) => {
      try {
        await f.service.repay(sweep.loanId!, {
          transactionId: sweep.transactionId,
          amountTinybar: sweep.lenderTinybar,
        });
        return "credited";
      } catch (error) {
        return error instanceof ServiceError && error.status === 422
          ? "retry"
          : "rejected";
      }
    },
  };
  return { f, ledger, executed, store, io, sweeper: new Sweeper(store, deps) };
}

test("sweeps a repayment account, repays the loan through the underwriting service, then forwards", async (t) => {
  const h = await harness();
  t.after(h.f.cleanup);
  await h.f.service.submit(h.f.request);
  const [sweep] = await h.sweeper.tick();
  assert.equal(sweep.status, "credited");
  assert.equal(sweep.lenderTinybar, "10500000");
  assert.equal(sweep.borrowerTinybar, "19500000");
  const loan = h.f.service.list().loans[0];
  assert.equal(loan.status, "repaid");
  assert.equal(loan.outstandingTinybar, "0");
  assert.equal(h.ledger.get(REPAYMENT), reserve);
  h.ledger.set(REPAYMENT, reserve + 8_000_000n);
  const [forward] = await h.sweeper.tick();
  assert.equal(forward.status, "settled");
  assert.equal(forward.loanId, undefined);
  assert.equal(forward.borrowerTinybar, "8000000");
  assert.deepEqual(await h.sweeper.tick(), []);
});

test("forwards revenue to an onboarded agent before its first loan, and still sweeps loans if the state is unreadable", async (t) => {
  const h = await harness();
  t.after(h.f.cleanup);
  const dora = {
    name: "dora.namelien.eth",
    accountId: "0.0.301",
    repaymentAccountId: "0.0.300",
  };
  h.sweeper.deps.onboarded = async () => [dora];
  h.ledger.set("0.0.300", reserve + 12_000_000n);
  const [forward] = await h.sweeper.tick();
  assert.equal(forward.repaymentAccountId, "0.0.300");
  assert.equal(forward.borrowerAccountId, "0.0.301");
  assert.equal(forward.loanId, undefined);
  assert.equal(forward.lenderTinybar, "0");
  assert.equal(forward.borrowerTinybar, "12000000");
  assert.equal(forward.status, "settled");
  assert.equal(h.ledger.get("0.0.300"), reserve);
  assert.deepEqual(await h.sweeper.tick(), []);

  h.sweeper.deps.onboarded = async () => {
    throw new Error("Unexpected end of JSON input");
  };
  await h.f.service.submit(h.f.request);
  const [repay] = await h.sweeper.tick();
  assert.equal(repay.status, "credited");
  assert.ok(
    h.io.logs.some((line) => /onboarding state: Unexpected/.test(line)),
  );
});

test("an unknown outcome blocks that account until the mirror resolves it, and is never resent", async (t) => {
  const h = await harness();
  t.after(h.f.cleanup);
  await h.f.service.submit(h.f.request);
  h.io.transfer = "unknown";
  const [pending] = await h.sweeper.tick();
  assert.equal(pending.status, "pending");
  assert.deepEqual(await h.sweeper.tick(), []);
  h.io.lookup = "success";
  assert.deepEqual(await h.sweeper.tick(), []);
  assert.equal(h.store.state.sweeps[pending.transactionId].status, "credited");
  assert.equal(h.executed.size, 1);
  assert.equal(h.f.service.list().loans[0].status, "repaid");
});

test("a sweep the mirror never sees is failed after the settle window, then replanned", async (t) => {
  const h = await harness();
  t.after(h.f.cleanup);
  await h.f.service.submit(h.f.request);
  h.io.transfer = "unknown";
  const [lost] = await h.sweeper.tick();
  h.f.state.now += SWEEP_POLICY.settleWindowMs - 1;
  assert.deepEqual(await h.sweeper.tick(), []);
  h.f.state.now += 1;
  h.io.transfer = "success";
  const [retry] = await h.sweeper.tick();
  assert.equal(h.store.state.sweeps[lost.transactionId].status, "failed");
  assert.notEqual(retry.transactionId, lost.transactionId);
  assert.equal(retry.status, "credited");
});

test("waits for the underwriting service to confirm a credit before sweeping again, and stops on refusal", async (t) => {
  const h = await harness();
  t.after(h.f.cleanup);
  await h.f.service.submit(h.f.request);
  // The mirror lags: the underwriting service answers 422 until it sees the sweep.
  const verify = h.f.deps.verifyPayment;
  h.f.deps.verifyPayment = async () => false;
  const [sweep] = await h.sweeper.tick();
  assert.equal(sweep.status, "settled");
  h.ledger.set(REPAYMENT, reserve + 50_000_000n);
  assert.deepEqual(await h.sweeper.tick(), []);
  h.f.deps.verifyPayment = verify;
  await h.sweeper.tick();
  assert.equal(h.store.state.sweeps[sweep.transactionId].status, "credited");

  // A sweep already credited to one loan is refused for another and not retried.
  const second = await h.f.service.submit({
    ...h.f.request,
    requestId: "request-002",
  });
  Object.assign(h.store.state.sweeps[sweep.transactionId], {
    status: "settled",
    loanId: second.id,
  });
  await h.sweeper.tick();
  await h.sweeper.tick();
  assert.equal(h.store.state.sweeps[sweep.transactionId].status, "rejected");
  assert.equal(
    h.f.service.list().loans.find((loan) => loan.id === second.id)!
      .outstandingTinybar,
    "10500000",
  );
  assert.equal(
    h.io.logs.filter((line) => /resolve by hand/.test(line)).length,
    1,
  );
});

test("sweep state survives restarts and only one sweeper may own it", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "namelien-sweep-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "sweeps.json");
  const store = new SweepStore(path);
  await store.start();
  await assert.rejects(new SweepStore(path).start(), /another sweeper/);
  store.state.sweeps.x = { status: "pending" } as Sweep;
  await store.save();
  await store.close();
  const reopened = new SweepStore(path);
  await reopened.start();
  t.after(() => reopened.close());
  assert.equal(reopened.state.sweeps.x.status, "pending");
});

test("does not plan from a mirror balance taken before the last sweep settled", async (t) => {
  const h = await harness();
  t.after(h.f.cleanup);
  await h.f.service.submit(h.f.request);
  h.ledger.set(REPAYMENT, reserve + 20_000_000n);
  const [first] = await h.sweeper.tick();
  assert.equal(first.lenderTinybar, "10000000");
  h.ledger.set(REPAYMENT, reserve + 20_000_000n);
  h.f.state.now += 30_000;
  h.io.mirrorLagMs = 30_001;
  assert.deepEqual(await h.sweeper.tick(), []);
  assert.ok(h.io.logs.some((line) => /waiting for the mirror/.test(line)));
  h.io.mirrorLagMs = 2_000;
  const [second] = await h.sweeper.tick();
  assert.equal(second.lenderTinybar, "500000");
});
