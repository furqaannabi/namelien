import assert from "node:assert/strict";
import { test } from "node:test";
import { type MirrorTransaction, settledReceipts, x402Receipt } from "../src/settlements.ts";

const FACILITATOR = "0.0.700";
const BORROWER = "0.0.100";
const REPAYMENT = "0.0.200";
const NOW = Date.parse("2026-12-04T08:00:00Z");

// A mirror record of an x402 settlement: the customer pays the payee, the facilitator pays the fee.
function settlement(id: string, payee: string, amount: number, overrides: MirrorTransaction = {}) {
  return {
    transaction_id: `${FACILITATOR}-${id}`,
    consensus_timestamp: `${id.split("-")[0]}.000000001`,
    name: "CRYPTOTRANSFER",
    nonce: 0,
    scheduled: false,
    result: "SUCCESS",
    transfers: [
      { account: "0.0.300", amount: -amount },
      { account: payee, amount },
      { account: FACILITATOR, amount: -90_000 },
      { account: "0.0.3", amount: 4_000 },
      { account: "0.0.98", amount: 86_000 },
    ],
    ...overrides,
  };
}

test("reads a facilitator-paid x402 settlement as a receipt and rejects anything else", () => {
  const tx = settlement("1796370000-000000001", REPAYMENT, 40_000_000);
  assert.deepEqual(x402Receipt(tx, REPAYMENT, FACILITATOR), {
    transactionId: `${FACILITATOR}-1796370000-000000001`,
    payerAccountId: "0.0.300",
    payToAccountId: REPAYMENT,
    amountTinybar: "40000000",
  });
  assert.equal(x402Receipt(tx, BORROWER, FACILITATOR), undefined, "paid to someone else");
  const selfPaid = { ...tx, transaction_id: "0.0.300-1796370000-000000001" };
  assert.equal(x402Receipt(selfPaid, REPAYMENT, FACILITATOR), undefined, "not settled by our facilitator");
  assert.equal(x402Receipt({ ...tx, nonce: 1 }, REPAYMENT, FACILITATOR), undefined, "child transaction");
  assert.equal(x402Receipt({ ...tx, scheduled: true }, REPAYMENT, FACILITATOR), undefined);
  assert.equal(x402Receipt({ ...tx, result: "INSUFFICIENT_PAYER_BALANCE" }, REPAYMENT, FACILITATOR), undefined);
  const twoPayers = { ...tx, transfers: [...tx.transfers, { account: "0.0.301", amount: -1 }] };
  assert.equal(x402Receipt(twoPayers, REPAYMENT, FACILITATOR), undefined);
  const unsafe = { ...tx, transfers: [{ account: REPAYMENT, amount: 2 ** 60 }] };
  assert.throws(() => x402Receipt(unsafe, REPAYMENT, FACILITATOR), /unsafe amount/);
});

test("collects receipts for both accounts across mirror pages, newest first and without duplicates", async () => {
  const urls: string[] = [];
  const pages: Record<string, unknown> = {
    [BORROWER]: {
      transactions: [settlement("1796360000-000000001", BORROWER, 10_000_000)],
      links: { next: `/api/v1/transactions?account.id=${BORROWER}&page=2` },
    },
    page2: { transactions: [settlement("1796350000-000000001", BORROWER, 20_000_000)], links: { next: null } },
    [REPAYMENT]: {
      transactions: [
        settlement("1796370000-000000001", REPAYMENT, 40_000_000),
        settlement("1796370000-000000001", REPAYMENT, 40_000_000),
        settlement("1796369000-000000001", REPAYMENT, 5, { transaction_id: "0.0.300-1796369000-000000001" }),
      ],
      links: { next: null },
    },
  };
  const fetcher = (async (input: URL) => {
    urls.push(input.toString());
    const key = input.searchParams.get("page") === "2" ? "page2" : input.searchParams.get("account.id")!;
    return Response.json(pages[key]);
  }) as typeof fetch;
  const receipts = await settledReceipts([BORROWER, REPAYMENT], { facilitatorAccountId: FACILITATOR, now: NOW, fetcher });
  assert.deepEqual(
    receipts.map((receipt) => [receipt.payToAccountId, receipt.amountTinybar]),
    [
      [REPAYMENT, "40000000"],
      [BORROWER, "10000000"],
      [BORROWER, "20000000"],
    ],
  );
  assert.equal(urls.length, 3);
  assert.match(urls[0], /^https:\/\/testnet\.mirrornode\.hedera\.com\/api\/v1\/transactions\?/);
  assert.match(urls[0], /timestamp=gte%3A1795766400/, "7-day revenue window");
});

test("fails on foreign pagination links and mirror errors instead of returning partial history", async () => {
  const options = { facilitatorAccountId: FACILITATOR, now: NOW };
  const foreign = (async () =>
    Response.json({ transactions: [], links: { next: "https://evil.test/api/v1/transactions" } })) as typeof fetch;
  await assert.rejects(settledReceipts([BORROWER], { ...options, fetcher: foreign }), /Invalid mirror pagination/);
  const down = (async () => new Response("", { status: 503 })) as typeof fetch;
  await assert.rejects(settledReceipts([BORROWER], { ...options, fetcher: down }), /Mirror node unavailable \(503\)/);
});

test("retries a refused or hung mirror connection before giving up", async () => {
  let calls = 0;
  const flaky = (async () => {
    if (++calls === 1) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (calls < 4) throw new TypeError("fetch failed");
    return Response.json({ transactions: [settlement("1796370000-000000001", REPAYMENT, 40_000_000)], links: { next: null } });
  }) as typeof fetch;
  const receipts = await settledReceipts([REPAYMENT], { facilitatorAccountId: FACILITATOR, now: NOW, fetcher: flaky });
  assert.equal(receipts.length, 1);
  assert.equal(calls, 4);
  calls = 0;
  const refused = (async () => {
    calls++;
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(settledReceipts([REPAYMENT], { facilitatorAccountId: FACILITATOR, now: NOW, fetcher: refused }));
  assert.equal(calls, 4);
});
