import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
// The underwriter's own parser: the adapter's output must pass it unchanged.
import { isFresh, parseBorrower } from "../../agents/src/domain.ts";
import { createAdapter, type Observation } from "../src/adapter.ts";
import type { Receipt } from "../src/settlements.ts";

const ADAPTER = "a".repeat(40);
const LOCK = "sepolia:0xf77bc94eaa73f3ec9f8cccd6b00bc878f2f09f4dd1b7a7aa5c6345c6e9b2719b";
const NOW = Date.parse("2026-12-04T10:00:00.000Z");
const names: Record<string, Observation> = {
  "bob.namelien.eth": { accountId: "0.0.100", repaymentAccountId: "0.0.200", paymentLocked: true, lockReference: LOCK },
  "eve.namelien.eth": { accountId: "0.0.300", repaymentAccountId: "0.0.400", paymentLocked: false, lockReference: LOCK },
};

// Settlements on the "mirror", by payee. Only the borrower's two accounts may be asked for.
const receipt = (transactionId: string, payToAccountId: string, amountTinybar: string): Receipt => ({
  transactionId,
  payerAccountId: "0.0.555",
  payToAccountId,
  amountTinybar,
});
const settled: Record<string, Receipt[]> = {
  "0.0.100": [receipt("0.0.700-1796370001-000000002", "0.0.100", "10000000")],
  "0.0.200": [receipt("0.0.700-1796370000-000000001", "0.0.200", "40000000")],
};
const asked: { payees: string[]; now: number }[] = [];
let mirrorDown = false;

let base: string;
let server: ReturnType<typeof createAdapter>;

before(async () => {
  server = createAdapter({
    observe: async (name) => names[name],
    receipts: async (payees, now) => {
      if (mirrorDown) throw new Error("Mirror node unavailable (503)");
      asked.push({ payees, now });
      return payees.flatMap((payee) => settled[payee] ?? []);
    },
    adapterToken: ADAPTER,
    now: () => NOW,
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((done) => server.close(done));
});

const borrower = (name: string, token = ADAPTER) =>
  fetch(`${base}/borrowers/${name}`, { headers: { Authorization: `Bearer ${token}` } });

test("only the adapter token reads borrowers", async () => {
  assert.equal((await borrower("bob.namelien.eth", "wrong".repeat(8))).status, 401);
  assert.equal((await fetch(`${base}/borrowers/bob.namelien.eth`)).status, 401);
  assert.throws(() => createAdapter({ observe: async () => undefined, receipts: async () => [], adapterToken: "short" }));
});

test("unknown and foreign names are not found", async () => {
  assert.equal((await borrower("carol.namelien.eth")).status, 404);
  assert.equal((await borrower("vitalik.eth")).status, 404);
  assert.equal((await borrower("Bob.namelien.eth")).status, 404);
});

test("a locked borrower passes the underwriter's parser with its receipts", async () => {
  asked.length = 0;
  const response = await borrower("bob.namelien.eth");
  assert.equal(response.status, 200);
  const parsed = parseBorrower(await response.json(), "bob.namelien.eth");
  assert.equal(parsed.paymentLocked, true);
  assert.equal(parsed.lockReference, LOCK);
  assert.ok(isFresh(parsed.observedAt, NOW));
  assert.deepEqual(parsed.receipts.map((r) => r.transactionId).sort(), [
    "0.0.700-1796370000-000000001",
    "0.0.700-1796370001-000000002",
  ]);
  assert.deepEqual(asked, [{ payees: ["0.0.100", "0.0.200"], now: NOW }], "reads only the borrower's two accounts");
});

test("an unlocked borrower reports no lock reference", async () => {
  const parsed = parseBorrower(await (await borrower("eve.namelien.eth")).json(), "eve.namelien.eth");
  assert.equal(parsed.paymentLocked, false);
  assert.equal(parsed.lockReference, "");
});

test("a mirror failure fails closed", async () => {
  mirrorDown = true;
  try {
    assert.equal((await borrower("bob.namelien.eth")).status, 502);
  } finally {
    mirrorDown = false;
  }
});

test("receipts are no longer reported to the adapter", async () => {
  const response = await fetch(`${base}/receipts`, { method: "POST", headers: { Authorization: `Bearer ${ADAPTER}` } });
  assert.equal(response.status, 404);
});
