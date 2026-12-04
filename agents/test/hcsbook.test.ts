import assert from "node:assert/strict";
import { test } from "node:test";
import { bookHolds, readHcsBook } from "../src/hcsbook.ts";
import { MirrorNode } from "../src/revenue.ts";

const TOPIC = "0.0.700";
const LENDER = "0.0.900";
const BORROWER = "0.0.100";
const REPAYMENT = "0.0.200";
const LENDER_KEY = { _type: "ECDSA_SECP256K1", key: "02aa" };
const DISBURSEMENT = "0.0.900-1796000000-000000001";
const REPAYMENTS = [
  "0.0.200-1796000100-000000001",
  "0.0.200-1796000200-000000001",
];

let sequence = 0;
const event = (
  loanId: string,
  type: string,
  details: Record<string, string>,
) => ({
  v: 1,
  id: `event-${++sequence}`,
  loanId,
  type,
  createdAt: "2026-12-01T10:00:00.000Z",
  details: { decisionHash: "ab".repeat(32), ...details },
});
const decision = event("loan-1", "decision", {
  status: "approved",
  borrowerName: "bob.namelien.eth",
  accountId: BORROWER,
  repaymentAccountId: REPAYMENT,
  amountTinybar: "10000000",
  feeTinybar: "500000",
  outstandingTinybar: "10500000",
  reasoning: "Verified revenue supports the principal. ".repeat(20),
});
const lifecycle = [
  event("loan-1", "disbursement_intent", {
    status: "disbursing",
    transactionId: DISBURSEMENT,
    amountTinybar: "10000000",
  }),
  event("loan-1", "disbursed", {
    status: "disbursed",
    transactionId: DISBURSEMENT,
  }),
  event("loan-1", "repayment", {
    status: "disbursed",
    transactionId: REPAYMENTS[0],
    amountTinybar: "5000000",
    outstandingTinybar: "5500000",
  }),
  event("loan-1", "repayment", {
    status: "repaid",
    transactionId: REPAYMENTS[1],
    amountTinybar: "5500000",
    outstandingTinybar: "0",
  }),
  event("loan-2", "decision", {
    status: "denied",
    borrowerName: "eve.namelien.eth",
    amountTinybar: "0",
  }),
];

const b64 = (value: unknown) =>
  Buffer.from(
    typeof value === "string" ? value : JSON.stringify(value),
  ).toString("base64");
// The decision is larger than one chunk: two messages sharing an initial transaction ID.
function chunked(value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value));
  const half = Math.ceil(bytes.length / 2);
  const start = {
    account_id: LENDER,
    transaction_valid_start: "1796000000.000000000",
    nonce: 0,
  };
  return [bytes.subarray(0, half), bytes.subarray(half)].map((part, i) => ({
    message: part.toString("base64"),
    chunk_info: { initial_transaction_id: start, number: i + 1, total: 2 },
  }));
}
// A mirror CRYPTOTRANSFER: payer -> payee for amount, payer also pays a fee.
const transfer = (
  id: string,
  payer: string,
  payee: string,
  amount: number,
) => ({
  transactions: [
    {
      transaction_id: id,
      consensus_timestamp: `${id.split("-")[1]}.000000001`,
      name: "CRYPTOTRANSFER",
      result: "SUCCESS",
      nonce: 0,
      scheduled: false,
      transfers: [
        { account: payer, amount: -amount - 100_000 },
        { account: payee, amount },
        { account: "0.0.98", amount: 100_000 },
      ],
    },
  ],
});

function mirror(messages: unknown[], overrides: Record<string, unknown> = {}) {
  const pageTwo = `/api/v1/topics/${TOPIC}/messages?limit=100&order=asc&sequencenumber=gt:3`;
  const routes: Record<string, unknown> = {
    [`/api/v1/topics/${TOPIC}/messages?limit=100&order=asc`]: {
      messages: messages.slice(0, 3),
      links: { next: pageTwo },
    },
    [pageTwo]: { messages: messages.slice(3), links: { next: null } },
    [`/api/v1/topics/${TOPIC}`]: { topic_id: TOPIC, submit_key: LENDER_KEY },
    [`/api/v1/accounts/${LENDER}?transactions=false`]: {
      account: LENDER,
      key: LENDER_KEY,
    },
    [`/api/v1/transactions/${DISBURSEMENT}`]: transfer(
      DISBURSEMENT,
      LENDER,
      BORROWER,
      10_000_000,
    ),
    [`/api/v1/transactions/${REPAYMENTS[0]}`]: transfer(
      REPAYMENTS[0],
      REPAYMENT,
      LENDER,
      5_000_000,
    ),
    [`/api/v1/transactions/${REPAYMENTS[1]}`]: transfer(
      REPAYMENTS[1],
      REPAYMENT,
      LENDER,
      5_500_000,
    ),
    ...overrides,
  };
  const fetcher = (async (input: URL) => {
    const route = routes[input.pathname + input.search];
    return route === undefined
      ? new Response("", { status: 404 })
      : Response.json(route);
  }) as typeof fetch;
  return new MirrorNode("https://mirror.test", fetcher);
}

test("rebuilds each loan from chunked topic messages across pages and matches its transfers", async () => {
  const messages = [
    ...chunked(decision),
    ...lifecycle.map((e) => ({ message: b64(e), chunk_info: null })),
  ];
  const book = await readHcsBook(mirror(messages), TOPIC, LENDER);
  assert.equal(book.writtenByLender, true);
  assert.equal(book.events, 6);
  assert.deepEqual([book.unreadable, book.orphans], [0, 0]);
  const [bob, eve] = book.loans;
  assert.equal(bob.status, "repaid");
  assert.equal(bob.outstandingTinybar, "0");
  assert.equal(bob.feeTinybar, "500000");
  assert.deepEqual(bob.disbursement, {
    transactionId: DISBURSEMENT,
    amountTinybar: "10000000",
    verified: true,
  });
  assert.deepEqual(
    bob.repayments.map((r) => [r.amountTinybar, r.verified]),
    [
      ["5000000", true],
      ["5500000", true],
    ],
  );
  assert.equal(eve.status, "denied");
  assert.equal(eve.disbursement, undefined);
  assert.equal(bookHolds(book), true);
});

test("flags another writer, unreadable messages, orphan events and transfers the mirror never saw", async () => {
  const orphan = event("loan-9", "repayment", {
    status: "disbursed",
    transactionId: REPAYMENTS[0],
    amountTinybar: "1",
  });
  const messages = [
    ...chunked(decision),
    { message: b64("not json"), chunk_info: null },
    ...[...lifecycle, orphan].map((e) => ({
      message: b64(e),
      chunk_info: null,
    })),
    chunked(decision)[0], // a chunk whose other half never arrived
  ];
  const book = await readHcsBook(
    mirror(messages, {
      [`/api/v1/topics/${TOPIC}`]: {
        topic_id: TOPIC,
        submit_key: { _type: "ED25519", key: "ff" },
      },
      [`/api/v1/transactions/${REPAYMENTS[1]}`]: undefined,
    }),
    TOPIC,
    LENDER,
  );
  assert.equal(book.writtenByLender, false);
  assert.deepEqual([book.unreadable, book.orphans], [2, 1]);
  assert.deepEqual(
    book.loans[0].repayments.map((r) => r.verified),
    [true, false],
  );
  assert.equal(bookHolds(book), false);
});
