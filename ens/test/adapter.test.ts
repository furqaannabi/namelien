import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
// The underwriter's own parser: the adapter's output must pass it unchanged.
import { isFresh, parseBorrower } from "../../agents/src/domain.ts";
import { createAdapter, type Observation } from "../src/adapter.ts";
import { ReceiptStore } from "../src/receipts.ts";

const ADAPTER = "a".repeat(40);
const RECEIPTS = "r".repeat(40);
const LOCK = "sepolia:0xf77bc94eaa73f3ec9f8cccd6b00bc878f2f09f4dd1b7a7aa5c6345c6e9b2719b";
const NOW = Date.parse("2026-12-04T10:00:00.000Z");
const names: Record<string, Observation> = {
  "bob.namelien.eth": { accountId: "0.0.100", repaymentAccountId: "0.0.200", paymentLocked: true, lockReference: LOCK },
  "eve.namelien.eth": { accountId: "0.0.300", repaymentAccountId: "0.0.400", paymentLocked: false, lockReference: LOCK },
};

let dir: string;
let base: string;
let server: ReturnType<typeof createAdapter>;
let clock = NOW;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "namelien-adapter-"));
  const store = new ReceiptStore(join(dir, "receipts.jsonl"));
  await store.load();
  server = createAdapter({
    observe: async (name) => names[name],
    store,
    adapterToken: ADAPTER,
    receiptsToken: RECEIPTS,
    now: () => clock,
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((done) => server.close(done));
  await rm(dir, { recursive: true, force: true });
});

const borrower = (name: string, token = ADAPTER) =>
  fetch(`${base}/borrowers/${name}`, { headers: { Authorization: `Bearer ${token}` } });
const report = (body: unknown, token = RECEIPTS) =>
  fetch(`${base}/receipts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const receipt = (overrides: Record<string, unknown> = {}) => ({
  transactionId: "0.0.900@1796370000.000000001",
  payerAccountId: "0.0.555",
  payToAccountId: "0.0.200",
  amountTinybar: "40000000",
  ...overrides,
});

test("each token opens only its own endpoint", async () => {
  assert.equal((await borrower("bob.namelien.eth", "wrong".repeat(8))).status, 401);
  assert.equal((await borrower("bob.namelien.eth", RECEIPTS)).status, 401);
  assert.equal((await report(receipt(), ADAPTER)).status, 401);
  assert.equal((await fetch(`${base}/borrowers/bob.namelien.eth`)).status, 401);
});

test("unknown and foreign names are not found", async () => {
  assert.equal((await borrower("carol.namelien.eth")).status, 404);
  assert.equal((await borrower("vitalik.eth")).status, 404);
  assert.equal((await borrower("Bob.namelien.eth")).status, 404);
});

test("a locked borrower passes the underwriter's parser with its receipts", async () => {
  clock = NOW;
  assert.equal((await report(receipt())).status, 201);
  assert.equal((await report(receipt())).status, 200, "identical report is idempotent");
  assert.equal((await report(receipt({ amountTinybar: "1" }))).status, 409, "conflicting report rejected");
  // To the borrower's own account: counts. To another payee, or tagged for another borrower: excluded.
  await report(receipt({ transactionId: "0.0.901-1796370001-000000002", payToAccountId: "0.0.100" }));
  await report(receipt({ transactionId: "0.0.902-1796370002-000000003", payToAccountId: "0.0.999" }));
  await report(receipt({ transactionId: "0.0.903-1796370003-000000004", borrowerName: "eve.namelien.eth" }));

  const response = await borrower("bob.namelien.eth");
  assert.equal(response.status, 200);
  const body = await response.json();
  const parsed = parseBorrower(body, "bob.namelien.eth");
  assert.equal(parsed.paymentLocked, true);
  assert.equal(parsed.lockReference, LOCK);
  assert.ok(isFresh(parsed.observedAt, NOW));
  assert.deepEqual(parsed.receipts.map((r) => r.transactionId).sort(), [
    "0.0.900-1796370000-000000001",
    "0.0.901-1796370001-000000002",
  ]);
});

test("an unlocked borrower reports no lock reference", async () => {
  const parsed = parseBorrower(await (await borrower("eve.namelien.eth")).json(), "eve.namelien.eth");
  assert.equal(parsed.paymentLocked, false);
  assert.equal(parsed.lockReference, "");
});

test("receipts older than the revenue window drop out", async () => {
  clock = NOW + 9 * 24 * 60 * 60 * 1000;
  const parsed = parseBorrower(await (await borrower("bob.namelien.eth")).json(), "bob.namelien.eth");
  assert.equal(parsed.receipts.length, 0);
  clock = NOW;
});

test("malformed receipts are rejected", async () => {
  assert.equal((await report(receipt({ amountTinybar: "1.5" }))).status, 400);
  assert.equal((await report(receipt({ payToAccountId: "0x00000000000000000000000000000000000000c8" }))).status, 400);
  assert.equal((await report(receipt({ payerAccountId: "0.0.200" }))).status, 400, "payer equals payee");
});

test("receipts survive a restart", async () => {
  const reloaded = new ReceiptStore(join(dir, "receipts.jsonl"));
  await reloaded.load();
  assert.equal(reloaded.forBorrower("bob.namelien.eth", ["0.0.100", "0.0.200"], NOW).length, 2);
});
