import assert from "node:assert/strict";
import { test } from "node:test";
import { MirrorNode } from "../src/revenue.ts";
import { type Borrower, type PaymentReceipt } from "../src/domain.ts";

const now = Date.parse("2026-12-04T08:00:00Z");
const id = "0.0.900-1796370000-000000001";
const receipt: PaymentReceipt = {
  transactionId: id,
  payerAccountId: "0.0.300",
  payToAccountId: "0.0.100",
  amountTinybar: "12345678",
};
const borrower: Borrower = {
  name: "bob.namelien.eth",
  accountId: "0.0.100",
  repaymentAccountId: "0.0.200",
  paymentLocked: true,
  lockReference: "lock",
  observedAt: new Date(now).toISOString(),
  receipts: [receipt],
};
const tx = {
  transaction_id: id,
  consensus_timestamp: `${now / 1000 - 10}.000000001`,
  name: "CRYPTOTRANSFER",
  nonce: 0,
  scheduled: false,
  result: "SUCCESS",
  transfers: [
    { account: "0.0.100", amount: 12345678 },
    { account: "0.0.300", amount: -12345678 },
  ],
};
const page = (transactions: unknown[], next: string | null = null) =>
  Response.json({ transactions, links: { next } });

test("follows pagination, counts only settled receipts, and deduplicates transaction IDs", async () => {
  const urls: string[] = [];
  const mirror = new MirrorNode("https://mirror.test", async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("page=2")) return page([tx, tx]);
    if (url.includes("0.0.100"))
      return page(
        [{ ...tx, transaction_id: "0.0.900-1796370001-000000001" }],
        "/api/v1/transactions?page=2",
      );
    return page([tx]);
  });
  const evidence = await mirror.revenue(borrower, "0.0.500", now);
  assert.equal(evidence.totalTinybar, receipt.amountTinybar);
  assert.deepEqual(evidence.transactionIds, [id]);
  assert.equal(urls.length, 3);
});

test("ignores top-ups, self payments, loan funding, wrong amounts and failed transactions", async () => {
  for (const changed of [
    { ...tx, result: "FAIL_INVALID" },
    { ...tx, nonce: 1 },
    { ...tx, scheduled: true },
    {
      ...tx,
      transfers: [
        { account: "0.0.100", amount: 1 },
        { account: "0.0.300", amount: -1 },
      ],
    },
    { ...tx, consensus_timestamp: `${now / 1000 + 100}.0` },
    { ...tx, consensus_timestamp: `${now / 1000 - 604801}.0` },
  ]) {
    const mirror = new MirrorNode("https://mirror.test", async () =>
      page([changed]),
    );
    assert.equal(
      (await mirror.revenue(borrower, "0.0.500", now)).totalTinybar,
      "0",
    );
  }
  for (const payer of ["0.0.100", "0.0.200", "0.0.500"]) {
    const mirror = new MirrorNode("https://mirror.test", async () =>
      page([tx]),
    );
    assert.equal(
      (
        await mirror.revenue(
          { ...borrower, receipts: [{ ...receipt, payerAccountId: payer }] },
          "0.0.500",
          now,
        )
      ).totalTinybar,
      "0",
    );
  }
});

test("fails closed on unsafe int64 values, conflicting receipts and unavailable mirror", async () => {
  const mirror = new MirrorNode("https://mirror.test", async () =>
    page([
      {
        ...tx,
        transfers: [
          { account: "0.0.100", amount: Number.MAX_SAFE_INTEGER + 1 },
        ],
      },
    ]),
  );
  await assert.rejects(
    mirror.revenue(borrower, "0.0.500", now),
    /unsafe monetary/,
  );
  await assert.rejects(
    mirror.revenue(
      { ...borrower, receipts: [receipt, { ...receipt, amountTinybar: "1" }] },
      "0.0.500",
      now,
    ),
    /Conflicting/,
  );
  const unavailable = new MirrorNode(
    "https://mirror.test",
    async () => new Response("", { status: 503 }),
  );
  await assert.rejects(
    unavailable.revenue(borrower, "0.0.500", now),
    /unavailable/,
  );
});

test("does not send mirror requests to a pagination URL on another origin", async () => {
  let calls = 0;
  const mirror = new MirrorNode("https://mirror.test", async () => {
    calls++;
    return page([], "https://evil.test/api/v1/transactions");
  });
  await assert.rejects(
    mirror.revenue(borrower, "0.0.500", now),
    /pagination URL/,
  );
  assert.equal(calls, 1);
});

test("detects pagination loops instead of underwriting partial history", async () => {
  const mirror = new MirrorNode("https://mirror.test", async () =>
    page([], "/api/v1/transactions?page=2"),
  );
  await assert.rejects(mirror.revenue(borrower, "0.0.500", now), /incomplete/);
});

test("matches a repayment to its actual payee, payer and amount", async () => {
  const settledTx = {
    ...tx,
    consensus_timestamp: `${Math.floor(Date.now() / 1000) - 10}.000000001`,
  };
  const mirror = new MirrorNode("https://mirror.test", async () =>
    Response.json({ transactions: [settledTx] }),
  );
  assert.equal(await mirror.payment(receipt), true);
  assert.equal(await mirror.payment({ ...receipt, amountTinybar: "1" }), false);
  assert.equal(await mirror.payment(receipt, new Date().toISOString()), false);
});

test("lender balance must include the most recent loan before it is spendable again", async () => {
  let snapshot = "1796370000.000000001";
  const mirror = new MirrorNode("https://mirror.test", async (input) =>
    String(input).includes("/accounts/")
      ? Response.json({ balance: { balance: 115000000, timestamp: snapshot } })
      : Response.json({
          transactions: [
            { ...tx, consensus_timestamp: "1796370000.000000002" },
          ],
        }),
  );
  assert.equal(await mirror.balance("0.0.500"), "115000000");
  await assert.rejects(mirror.balance("0.0.500", id), /not caught up/);
  snapshot = "1796370000.000000002";
  assert.equal(await mirror.balance("0.0.500", id), "115000000");
  snapshot = "invalid";
  await assert.rejects(mirror.balance("0.0.500", id), /timestamp/);
});

test("missing loan consensus data cannot unlock an old lender balance", async () => {
  const mirror = new MirrorNode("https://mirror.test", async (input) =>
    String(input).includes("/accounts/")
      ? Response.json({
          balance: { balance: 115000000, timestamp: "1796370000.0" },
        })
      : Response.json({ transactions: [] }),
  );
  await assert.rejects(mirror.balance("0.0.500", id), /not caught up/);
});

test("retries a refused mirror connection, but not an HTTP error", async () => {
  let calls = 0;
  const flaky = (async () => {
    if (++calls < 4) throw new TypeError("fetch failed");
    return Response.json({ ok: true });
  }) as typeof fetch;
  assert.deepEqual(
    await new MirrorNode(undefined, flaky).get("/api/v1/network/nodes"),
    { ok: true },
  );
  assert.equal(calls, 4);

  calls = 0;
  const down = (async () => {
    calls++;
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(
    new MirrorNode(undefined, down).get("/api/v1/network/nodes"),
    /fetch failed/,
  );
  assert.equal(calls, 4, "gives up after four attempts");

  calls = 0;
  const unavailable = (async () => {
    calls++;
    return new Response("", { status: 503 });
  }) as typeof fetch;
  await assert.rejects(
    new MirrorNode(undefined, unavailable).get("/api/v1/network/nodes"),
    /unavailable \(503\)/,
  );
  assert.equal(calls, 1);
});
