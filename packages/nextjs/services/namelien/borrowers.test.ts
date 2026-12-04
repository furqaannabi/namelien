import assert from "node:assert/strict";
import { test } from "node:test";
import { borrowerDirectory, settledReceipts, x402Receipt } from "~~/services/namelien/borrowers";
import { PaymentRecordError, hederaAccountForEvmAddress, requirePayToName } from "~~/services/namelien/paymentRecord";

const FACILITATOR = "0.0.700";
const BORROWER = "0.0.100";
const REPAYMENT = "0.0.200";
const now = Date.parse("2026-12-04T08:00:00Z");

function settlement(id: string, payee: string, amount: number, overrides: Record<string, unknown> = {}) {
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
  assert.equal(x402Receipt(tx, BORROWER, FACILITATOR), undefined);
  assert.equal(
    x402Receipt({ ...tx, transaction_id: "0.0.300-1796370000-000000001" }, REPAYMENT, FACILITATOR),
    undefined,
  );
  assert.equal(x402Receipt({ ...tx, nonce: 1 }, REPAYMENT, FACILITATOR), undefined);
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
  const receipts = await settledReceipts([BORROWER, REPAYMENT], FACILITATOR, now, fetcher);
  assert.deepEqual(
    receipts.map(receipt => [receipt.payToAccountId, receipt.amountTinybar]),
    [
      [REPAYMENT, "40000000"],
      [BORROWER, "10000000"],
      [BORROWER, "20000000"],
    ],
  );
  assert.equal(urls.length, 3);
  assert.match(urls[0], /timestamp=gte%3A1795766400/);
  const foreign = (async () =>
    Response.json({ transactions: [], links: { next: "https://evil.test/api/v1/transactions" } })) as typeof fetch;
  await assert.rejects(settledReceipts([BORROWER], FACILITATOR, now, foreign), /Invalid mirror pagination/);
});

test("maps payment-record EVM addresses to Hedera account ids", async () => {
  const offline = (async () => assert.fail("long-zero addresses need no lookup")) as typeof fetch;
  assert.equal(await hederaAccountForEvmAddress("0x00000000000000000000000000000000000004d2", offline), "0.0.1234");
  const alias = "0x1111111111111111111111111111111111111111";
  const mirror = (async (input: URL) => {
    assert.equal(input.pathname, `/api/v1/accounts/${alias}`);
    return Response.json({ account: "0.0.4321" });
  }) as typeof fetch;
  assert.equal(await hederaAccountForEvmAddress(alias, mirror), "0.0.4321");
  const missing = (async () => new Response(null, { status: 404 })) as typeof fetch;
  await assert.rejects(hederaAccountForEvmAddress(alias, missing), PaymentRecordError);
});

test("only accepts well-formed borrower directory entries", () => {
  process.env.NAMELIEN_BORROWERS = JSON.stringify({
    "bob.namelien.eth": { accountId: BORROWER, repaymentAccountId: REPAYMENT },
  });
  assert.deepEqual(borrowerDirectory()["bob.namelien.eth"], { accountId: BORROWER, repaymentAccountId: REPAYMENT });
  process.env.NAMELIEN_BORROWERS = JSON.stringify({
    "Bob.eth": { accountId: BORROWER, repaymentAccountId: REPAYMENT },
  });
  assert.throws(() => borrowerDirectory(), /Invalid NAMELIEN_BORROWERS/);
  process.env.NAMELIEN_BORROWERS = JSON.stringify({ "bob.eth": { accountId: BORROWER, repaymentAccountId: BORROWER } });
  assert.throws(() => borrowerDirectory(), /Invalid NAMELIEN_BORROWERS/);
  delete process.env.NAMELIEN_BORROWERS;
});

test("a buyer paying by name only signs options that pay the name's current account", async () => {
  const resolve = async () => ({
    accountId: REPAYMENT,
    evmAddress: "0x0000000000000000000000000000000000000000" as const,
  });
  const challenge = { x402Version: 2, accepts: [{ payTo: BORROWER }, { payTo: REPAYMENT }] };
  assert.deepEqual((await requirePayToName(challenge, "bob.namelien.eth", resolve)).accepts, [{ payTo: REPAYMENT }]);
  await assert.rejects(
    requirePayToName({ x402Version: 2, accepts: [{ payTo: BORROWER }] }, "bob.namelien.eth", resolve),
    /asked for 0\.0\.100, but bob\.namelien\.eth's payment record says 0\.0\.200/,
  );
});
