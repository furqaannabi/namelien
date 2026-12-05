import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { PrivateKey } from "@hiero-ledger/sdk";
import {
  type AccountKey,
  applicationMessage,
  parseAccountKey,
  verifyApplication,
} from "../src/apply.ts";
import { type LoanRequest } from "../src/domain.ts";
import { APPLICATIONS_PER_MINUTE, createApi } from "../src/http.ts";
import { MirrorNode } from "../src/revenue.ts";
import { fixture } from "./helpers.ts";

function sign(key: PrivateKey, request: LoanRequest, expiresAt: string) {
  const message = new TextEncoder().encode(
    applicationMessage(request, expiresAt),
  );
  return Buffer.from(key.sign(message)).toString("hex");
}

function accountKey(key: PrivateKey): AccountKey {
  return {
    type: key.type === "secp256k1" ? "ECDSA_SECP256K1" : "ED25519",
    key: key.publicKey.toStringRaw(),
  };
}

async function borrowerFixture(key: PrivateKey) {
  const f = await fixture();
  f.deps.accountKey = async (accountId) => {
    assert.equal(accountId, f.state.accountId);
    return accountKey(key);
  };
  const application = (
    request: LoanRequest,
    signer = key,
    validForMs = 300_000,
  ) => {
    const expiresAt = new Date(f.state.now + validForMs).toISOString();
    return { request, expiresAt, signature: sign(signer, request, expiresAt) };
  };
  return { ...f, application };
}

test("a borrower applies with its own account key, and HCS records the signature", async (t) => {
  const key = PrivateKey.generateECDSA();
  const f = await borrowerFixture(key);
  t.after(f.cleanup);
  const application = f.application(f.request);
  const loan = await f.service.apply(application);
  assert.equal(f.state.sent.length, 1);
  assert.equal(loan.application?.signature, application.signature);
  const decision = f.state.audited.find((event) => event.type === "decision");
  assert.ok(decision);
  // The HCS record alone proves the borrower's key asked for these terms.
  assert.ok(
    verifyApplication(
      {
        request: f.request,
        expiresAt: decision.details.applicationExpiresAt,
        signature: decision.details.applicationSignature,
      },
      accountKey(key),
    ),
  );
});

test("the signed text is fixed: outside agents implement it from the README", () => {
  // Same literal as packages/nextjs/services/namelien/agentClient.test.ts.
  assert.equal(
    applicationMessage(
      {
        requestId: "mcp-0001-test",
        borrowerName: "alice.namelien.eth",
        amountTinybar: "10000000",
      },
      "2026-12-05T10:05:00.000Z",
    ),
    "Namelien loan application v1\nnetwork: hedera:testnet\nrequest: mcp-0001-test\nname: alice.namelien.eth\namount: 10000000 tinybar\nexpires: 2026-12-05T10:05:00.000Z",
  );
});

test("any other signature is refused before revenue, the models or HCS", async (t) => {
  const f = await borrowerFixture(PrivateKey.generateECDSA());
  t.after(f.cleanup);
  let revenueReads = 0;
  const revenue = f.deps.revenue;
  f.deps.revenue = (...args) => (revenueReads++, revenue(...args));
  const stranger = f.application(f.request, PrivateKey.generateECDSA());
  await assert.rejects(f.service.apply(stranger), { status: 401 });
  // Signed for 0.1 HBAR, sent asking for 0.2.
  const signed = f.application(f.request);
  await assert.rejects(
    f.service.apply({
      ...signed,
      request: { ...f.request, amountTinybar: "20000000" },
    }),
    { status: 401 },
  );
  assert.equal(revenueReads, 0);
  assert.equal(f.state.models, 0);
  assert.equal(f.state.audited.length, 0);
  assert.deepEqual(f.service.list().loans, []);
});

test("an application must be unexpired, valid for 10 minutes at most, and well formed", async (t) => {
  const f = await borrowerFixture(PrivateKey.generateECDSA());
  t.after(f.cleanup);
  await assert.rejects(
    f.service.apply(f.application(f.request, undefined, -1)),
    {
      status: 400,
    },
  );
  await assert.rejects(
    f.service.apply(f.application(f.request, undefined, 601_000)),
    { status: 400 },
  );
  await assert.rejects(
    f.service.apply({ ...f.application(f.request), signature: "00" }),
    { status: 400 },
  );
  assert.equal(f.state.models, 0);
});

test("signing the same request again returns its state, for its borrower only", async (t) => {
  const key = PrivateKey.generateED25519();
  const f = await borrowerFixture(key);
  t.after(f.cleanup);
  const first = await f.service.apply(f.application(f.request));
  f.state.now += 30_000;
  const again = await f.service.apply(f.application(f.request));
  assert.equal(again.id, first.id);
  assert.equal(again.status, first.status);
  assert.equal(f.state.sent.length, 1);
  assert.equal(f.state.models, 1);
  await assert.rejects(
    f.service.apply(f.application(f.request, PrivateKey.generateED25519())),
    { status: 401 },
  );
});

test("a name may make one new application every two minutes", async (t) => {
  const f = await borrowerFixture(PrivateKey.generateECDSA());
  t.after(f.cleanup);
  await f.service.apply(f.application(f.request));
  const next = {
    ...f.request,
    requestId: "request-002",
    amountTinybar: "5000000",
  };
  await assert.rejects(f.service.apply(f.application(next)), { status: 429 });
  f.state.now += 121_000;
  const loan = await f.service.apply(f.application(next));
  assert.equal(loan.id, "request-002");
});

test("only an account with a single ECDSA or ED25519 key can apply", async () => {
  const ecdsa = `02${"a".repeat(64)}`;
  assert.deepEqual(parseAccountKey({ _type: "ECDSA_SECP256K1", key: ecdsa }), {
    type: "ECDSA_SECP256K1",
    key: ecdsa,
  });
  for (const key of [
    { _type: "ProtobufEncoded", key: "2a0408011200" },
    { _type: "ED25519", key: "zz" },
    null,
  ])
    assert.throws(() => parseAccountKey(key), { status: 403 });
  const mirror = new MirrorNode("https://mirror.test", async (url) => {
    assert.equal(String(url), "https://mirror.test/api/v1/accounts/0.0.100");
    return Response.json({ key: { _type: "ECDSA_SECP256K1", key: ecdsa } });
  });
  assert.equal((await mirror.accountKey("0.0.100")).key, ecdsa);
});

test("POST /apply needs no token and is rate limited; every other route still does", async (t) => {
  const key = PrivateKey.generateECDSA();
  const f = await borrowerFixture(key);
  t.after(f.cleanup);
  const server = createApi(f.service, "a".repeat(32), "b".repeat(32));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const post = (body: unknown) =>
    fetch(`${base}/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const response = await post(f.application(f.request));
  assert.equal(response.status, 200);
  assert.equal(
    ((await response.json()) as { id: string }).id,
    f.request.requestId,
  );
  assert.equal((await fetch(`${base}/loans`)).status, 401);
  for (let i = 1; i < APPLICATIONS_PER_MINUTE; i++)
    assert.equal((await post({})).status, 400);
  assert.equal((await post(f.application(f.request))).status, 429);
});
