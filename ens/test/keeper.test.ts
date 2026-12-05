import assert from "node:assert/strict";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import {
  createKeeper,
  lockTarget,
  releaseDecision,
  RELOCK_HOLD_MS,
  type KeeperLoan,
  type LoanBook,
  type NameView,
} from "../src/keeper.ts";

const NAME = "bob.namelien.eth";
const OWN = "0.0.11724604";
const REPAY = "0.0.11724603";
const TOKEN = "k".repeat(40);
const locked: NameView = {
  name: NAME,
  accountId: OWN,
  routeAccountId: REPAY,
  savedRepaymentAccountId: REPAY,
};

function loan(
  id: string,
  status: string,
  outstanding = "0",
  repaymentAccountId = REPAY,
): KeeperLoan {
  return {
    id,
    request: { borrowerName: NAME },
    status,
    outstandingTinybar: outstanding,
    context: { borrower: { repaymentAccountId } },
  };
}
const onHcs = (loanId: string) => ({
  loanId,
  type: "repayment",
  hcs: { transactionId: "0.0.1@1.2", sequenceNumber: "9" },
});

test("releases only when every loan is repaid and on HCS", () => {
  const repaid: LoanBook = {
    loans: [loan("loan-0001", "repaid"), loan("loan-0002", "denied")],
    events: [onHcs("loan-0001")],
  };
  assert.deepEqual(releaseDecision(locked, repaid), {
    release: true,
    repaymentAccountId: REPAY,
  });

  const cases: [LoanBook, RegExp][] = [
    [{ loans: [], events: [] }, /no loans/],
    [
      { loans: [loan("loan-0001", "disbursed", "5250000")], events: [] },
      /disbursed/,
    ],
    [
      {
        loans: [
          loan("loan-0001", "repaid"),
          loan("loan-0002", "needs_approval"),
        ],
        events: [onHcs("loan-0001")],
      },
      /needs_approval/,
    ],
    [{ loans: [loan("loan-0001", "repaid")], events: [] }, /not on HCS/],
    [
      {
        loans: [loan("loan-0001", "repaid")],
        events: [{ ...onHcs("loan-0001"), hcs: undefined }],
      },
      /not on HCS/,
    ],
    [
      {
        loans: [loan("loan-0001", "repaid", "0", "0.0.999")],
        events: [onHcs("loan-0001")],
      },
      /by hand/,
    ],
    [{ loans: [loan("loan-0001", "denied")], events: [] }, /nothing repaid/],
  ];
  for (const [book, reason] of cases) {
    const decision = releaseDecision(locked, book);
    assert.equal(decision.release, false);
    assert.match((decision as { reason: string }).reason, reason);
  }
  assert.match(
    (
      releaseDecision({ ...locked, routeAccountId: OWN }, repaid) as {
        reason: string;
      }
    ).reason,
    /already released/,
  );
});

test("lock target prefers the saved repayment account", () => {
  assert.equal(lockTarget({ ...locked, routeAccountId: OWN }), REPAY);
  assert.equal(
    lockTarget({ name: NAME, accountId: OWN, routeAccountId: REPAY }),
    REPAY,
  ); // issued before the record existed
  assert.equal(
    lockTarget({ name: NAME, accountId: OWN, routeAccountId: OWN }),
    undefined,
  );
});

test("expired unsent approvals do not block release, but uncertain transfers still do", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const pending = {
    ...loan("loan-0002", "needs_approval", "11550000"),
    expiresAt: new Date(now - 1).toISOString(),
  };
  const book: LoanBook = {
    loans: [loan("loan-0001", "repaid"), pending],
    events: [onHcs("loan-0001")],
  };
  assert.equal(releaseDecision(locked, book, now).release, true);
  pending.expiresAt = new Date(now + 1).toISOString();
  assert.equal(releaseDecision(locked, book, now).release, false);
  pending.expiresAt = "invalid";
  assert.equal(releaseDecision(locked, book, now).release, false);
  pending.expiresAt = new Date(now - 1).toISOString();
  Object.assign(pending, {
    status: "execution_unknown",
    transactionId: "0.0.1@1.2",
  });
  assert.equal(releaseDecision(locked, book, now).release, false);
});

function fakeChain(view: NameView, book: LoanBook, clock = { now: 0 }) {
  const writes: { name: string; accountId: string; saveRepayment?: string }[] =
    [];
  // A new keeper on the same chain: what a restart looks like.
  const start = () => createKeeper({
    keeperToken: TOKEN,
    log: () => {},
    now: () => clock.now,
    loans: async () => book,
    readName: async (name) => (name === NAME ? { ...view } : undefined),
    setRoute: async (name, accountId, saveRepayment) => {
      writes.push({ name, accountId, saveRepayment });
      view.routeAccountId = accountId;
      view.lastChangeAt = clock.now; // mined now
      if (saveRepayment) view.savedRepaymentAccountId = saveRepayment;
      return { transactionHash: `0x${"ab".repeat(32)}`, blockNumber: 100n };
    },
  });
  return { keeper: start(), start, writes, view };
}

test("a sweep releases once, saving the repayment account, then leaves it", async () => {
  const chain = fakeChain(
    { name: NAME, accountId: OWN, routeAccountId: REPAY },
    { loans: [loan("loan-0001", "repaid")], events: [onHcs("loan-0001")] },
  );
  const first = await chain.keeper.sweep();
  assert.equal(first[0].released?.blockNumber, 100n);
  assert.deepEqual(chain.writes, [
    { name: NAME, accountId: OWN, saveRepayment: REPAY },
  ]);
  const second = await chain.keeper.sweep();
  assert.equal(second[0].reason, "already released");
  assert.equal(chain.writes.length, 1);
});

test("POST /lock points a released name back at its repayment account", async () => {
  const chain = fakeChain(
    { ...locked, routeAccountId: OWN },
    { loans: [], events: [] },
  );
  chain.keeper.server.listen(0, "127.0.0.1");
  await new Promise((resolve) =>
    chain.keeper.server.once("listening", resolve),
  );
  const { port } = chain.keeper.server.address() as AddressInfo;
  const post = (path: string, token = TOKEN) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
  try {
    assert.equal((await post(`/lock/${NAME}`, "wrong".repeat(10))).status, 401);
    assert.equal((await post("/lock/alice.namelien.eth")).status, 404);
    const response = await post(`/lock/${NAME}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.changed, true);
    assert.equal(body.repaymentAccountId, REPAY);
    assert.match(body.lockReference, /^sepolia:0x/);
    assert.deepEqual(chain.writes, [
      { name: NAME, accountId: REPAY, saveRepayment: undefined },
    ]);
    // Already locked: no second transaction.
    assert.equal((await (await post(`/lock/${NAME}`)).json()).changed, false);
    assert.equal(chain.writes.length, 1);
  } finally {
    chain.keeper.server.close();
  }
});

test("a name locked again stays locked for its new loan, then is released if none comes", async () => {
  const clock = { now: Date.parse("2026-12-05T10:00:00Z") };
  const chain = fakeChain(
    { ...locked, routeAccountId: OWN },
    { loans: [loan("loan-0001", "repaid")], events: [onHcs("loan-0001")] },
    clock,
  );
  assert.equal((await chain.keeper.lock(NAME)).changed, true);
  clock.now += 60_000;
  const held = await chain.keeper.sweep();
  assert.match(held[0].reason ?? "", /locked 60 s ago; held 15 min/);
  assert.equal(chain.view.routeAccountId, REPAY);
  clock.now += RELOCK_HOLD_MS;
  assert.ok((await chain.keeper.sweep())[0].released);
  assert.equal(chain.view.routeAccountId, OWN);
});

test("the hold survives a keeper restart, since it is read from the chain", async () => {
  const clock = { now: Date.parse("2026-12-05T10:00:00Z") };
  const chain = fakeChain(
    { ...locked, routeAccountId: OWN },
    { loans: [loan("loan-0001", "repaid")], events: [onHcs("loan-0001")] },
    clock,
  );
  assert.equal((await chain.keeper.lock(NAME)).changed, true);
  chain.keeper.server.close();
  // Restarted two minutes later: no memory of the lock, but the chain has it.
  const restarted = chain.start();
  clock.now += 2 * 60_000;
  assert.match((await restarted.sweep())[0].reason ?? "", /locked 120 s ago/);
  assert.equal(chain.view.routeAccountId, REPAY);
  clock.now += RELOCK_HOLD_MS;
  assert.ok((await restarted.sweep())[0].released);
  restarted.server.close();
});

test("an old lock does not hold a repaid name", async () => {
  const clock = { now: Date.parse("2026-12-05T10:00:00Z") };
  const chain = fakeChain(
    { ...locked, lastChangeAt: clock.now - 2 * RELOCK_HOLD_MS },
    { loans: [loan("loan-0001", "repaid")], events: [onHcs("loan-0001")] },
    clock,
  );
  assert.ok((await chain.keeper.sweep())[0].released);
  chain.keeper.server.close();
});
