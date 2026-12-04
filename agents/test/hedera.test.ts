import assert from "node:assert/strict";
import { test } from "node:test";
import { loanTransfer, sdkTransactionId } from "../src/hedera.ts";
import { fixture } from "./helpers.ts";

test("SDK transfer encodes exactly the approved tinybars and fixed transaction ID", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const loan = await f.service.submit(f.request);
  const tx = loanTransfer(loan, loan.transactionId!, f.deps.lenderAccountId);
  assert.equal(
    tx.transactionId!.toString(),
    sdkTransactionId(loan.transactionId!),
  );
  assert.equal(
    tx.hbarTransfers!.get("0.0.100")!.toTinybars().toString(),
    "10000000",
  );
  assert.equal(
    tx.hbarTransfers!.get("0.0.500")!.toTinybars().toString(),
    "-10000000",
  );
  assert.equal(tx.regenerateTransactionId, false);
  assert.equal(tx.maxTransactionFee!.toTinybars().toString(), "10000000");
});
