import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoanBook } from "../src/book.ts";
import { type PaymentReceipt } from "../src/domain.ts";
import { MirrorNode } from "../src/revenue.ts";
import { UnderwritingService } from "../src/service.ts";

console.log(
  "OFFLINE DEMO: simulated model, mirror, transfers and HCS. No network calls or real funds.",
);
const dir = await mkdtemp(join(tmpdir(), "namelien-demo-"));
const book = new LoanBook(join(dir, "book.json"));
await book.start();
let now = Date.now() - 1000,
  balance = 1_000_000_000n,
  locked = true,
  sends = 0,
  sequence = 0;
const receipt: PaymentReceipt = {
  transactionId: "0.0.900-1796370000-000000001",
  payerAccountId: "0.0.300",
  payToAccountId: "0.0.100",
  amountTinybar: "40000000",
};
const transactions = [
  {
    transaction_id: receipt.transactionId,
    consensus_timestamp: String((now - 10000) / 1000),
    result: "SUCCESS",
    name: "CRYPTOTRANSFER",
    nonce: 0,
    scheduled: false,
    transfers: [
      { account: "0.0.300", amount: -40000000 },
      { account: "0.0.100", amount: 40000000 },
    ],
  },
];
const mirror = new MirrorNode("https://offline.invalid", async () =>
  Response.json({ transactions, links: { next: null } }),
);
const service = new UnderwritingService(book, {
  lenderAccountId: "0.0.500",
  now: () => now,
  borrower: async (name) => ({
    name,
    accountId: "0.0.100",
    repaymentAccountId: "0.0.200",
    paymentLocked: locked,
    lockReference: "simulated-ens-lock",
    observedAt: new Date(now).toISOString(),
    receipts: [receipt],
  }),
  revenue: (borrower, time) => mirror.revenue(borrower, "0.0.500", time),
  balance: async () => balance.toString(),
  underwrite: async (context) => ({
    approve: true,
    amountTinybar: context.request.amountTinybar,
    reasoning:
      "Simulated underwriter: verified receipts support this small loan.",
  }),
  review: async () => ({
    veto: false,
    reasoning: "Simulated risk reviewer: within hard policy.",
  }),
  prepareTransactionId: () =>
    `0.0.500-1796370100-${String(sends + 1).padStart(9, "0")}`,
  transfer: async (loan) => {
    sends++;
    balance -= BigInt(loan.amountTinybar);
  },
  verifyPayment: (payment, after) => mirror.payment(payment, after),
  audit: async () => ({
    transactionId: `simulated-hcs-${++sequence}`,
    sequenceNumber: String(sequence),
  }),
});
try {
  const request = {
    requestId: "demo-small",
    borrowerName: "bob.namelien.eth",
    amountTinybar: "5000000",
  };
  const small = await service.submit(request);
  assert.equal(small.status, "disbursed");
  await service.submit(request);
  assert.equal(sends, 1);
  const large = await service.submit({
    ...request,
    requestId: "demo-large",
    amountTinybar: "20000000",
  });
  assert.equal(large.status, "needs_approval");
  assert.equal(sends, 1);
  const excessive = await service.submit({
    ...request,
    requestId: "demo-excessive",
    amountTinybar: "1000000000",
  });
  assert.equal(excessive.status, "denied");
  locked = false;
  const unlocked = await service.submit({
    ...request,
    requestId: "demo-unlocked",
  });
  assert.equal(unlocked.status, "denied");
  locked = true;
  const approved = await service.approve(large.id, large.decisionHash);
  assert.equal(approved.status, "disbursed");
  assert.equal(sends, 2);
  now += 1;
  const repayment = {
    transactionId: "0.0.200-1796370200-000000001",
    amountTinybar: small.outstandingTinybar,
  };
  transactions.push({
    transaction_id: repayment.transactionId,
    consensus_timestamp: String(now / 1000),
    result: "SUCCESS",
    name: "CRYPTOTRANSFER",
    nonce: 0,
    scheduled: false,
    transfers: [
      { account: "0.0.200", amount: -Number(repayment.amountTinybar) },
      { account: "0.0.500", amount: Number(repayment.amountTinybar) },
    ],
  });
  assert.equal((await service.repay(small.id, repayment)).status, "repaid");
  console.table([
    {
      scenario: "Small loan + duplicate retry",
      status: small.status,
      transfers: 1,
    },
    {
      scenario: "Large loan before human approval",
      status: large.status,
      transfers: 0,
    },
    { scenario: "Over-limit request", status: excessive.status, transfers: 0 },
    {
      scenario: "Unlocked payment route",
      status: unlocked.status,
      transfers: 0,
    },
    { scenario: "Exact human approval", status: approved.status, transfers: 1 },
    {
      scenario: "Verified principal + 5% fee repayment",
      status: "repaid",
      transfers: 0,
    },
  ]);
  console.log(
    `PASS: ${sends} simulated loan transfers; ${sequence} simulated HCS audit entries; duplicate request did not transfer twice.`,
  );
} finally {
  await book.close();
  await rm(dir, { recursive: true, force: true });
}
