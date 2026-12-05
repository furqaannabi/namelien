import { PrivateKey } from "@hiero-ledger/sdk";
import assert from "node:assert/strict";
import { test } from "node:test";
import { applicationMessage, buyFile, sendApplication } from "~~/services/namelien/agentClient";

const request = { requestId: "mcp-0001-test", borrowerName: "alice.namelien.eth", amountTinybar: "10000000" };
const FILE_ID = `0x${"ab".repeat(32)}`;

test("signs exactly the text the lender verifies", () => {
  // Same literal as agents/test/apply.test.ts: both sides of POST /apply.
  assert.equal(
    applicationMessage(request, "2026-12-05T10:05:00.000Z"),
    "Namelien loan application v1\nnetwork: hedera:testnet\nrequest: mcp-0001-test\nname: alice.namelien.eth\namount: 10000000 tinybar\nexpires: 2026-12-05T10:05:00.000Z",
  );
});

test("sends a signed application that verifies with the borrower's key", async () => {
  const key = PrivateKey.generateECDSA();
  const now = Date.parse("2026-12-05T10:00:00Z");
  const loan = await sendApplication({
    lenderUrl: "https://lender.test",
    privateKey: key,
    request,
    now,
    fetcher: (async (url: URL, init: RequestInit) => {
      assert.equal(String(url), "https://lender.test/apply");
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.request, request);
      assert.equal(body.expiresAt, "2026-12-05T10:05:00.000Z");
      const message = new TextEncoder().encode(applicationMessage(request, body.expiresAt));
      assert.ok(key.publicKey.verify(message, Buffer.from(body.signature, "hex")));
      return Response.json({ id: request.requestId, status: "disbursed" });
    }) as typeof fetch,
  });
  assert.equal(loan.status, "disbursed");
  await assert.rejects(
    sendApplication({
      lenderUrl: "https://lender.test",
      privateKey: key,
      request,
      fetcher: (async () => Response.json({ error: "Signed by another key" }, { status: 401 })) as typeof fetch,
    }),
    /The application failed \(401\): Signed by another key/,
  );
});

test("refuses a file priced above the agent's limit before asking to pay", async () => {
  const requests: string[] = [];
  const fetcher = (async (url: URL) => {
    requests.push(url.pathname);
    return Response.json({
      file: {
        fileId: FILE_ID,
        name: "report.md",
        mimeType: "text/markdown",
        isPublic: false,
        priceTinybar: "20000000",
        payToAccountId: "alice.namelien.eth",
      },
    });
  }) as typeof fetch;
  await assert.rejects(
    buyFile({
      appUrl: "https://app.test",
      fileId: FILE_ID,
      accountId: "0.0.1001",
      privateKey: PrivateKey.generateECDSA(),
      maxTinybar: 10_000_000n,
      fetcher,
    }),
    /costs 20000000 tinybar, more than the 10000000 you allowed/,
  );
  assert.deepEqual(requests, [`/api/files/${FILE_ID}`]);
});
