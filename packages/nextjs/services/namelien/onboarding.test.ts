import { PrivateKey } from "@hiero-ledger/sdk";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { onboard, onboardMessage, readIdentity, writeIdentity } from "~~/services/namelien/onboarding";

const now = () => Date.parse("2026-12-06T10:00:00Z");
const result = { accountId: "0.0.4321", evmAddress: "0xab", walletCreated: true, nameCreated: false };

test("signs exactly the text the keeper verifies", () => {
  // Same literal as ens/test/onboard.test.ts: both sides of POST /onboard.
  assert.equal(
    onboardMessage("02ab", { label: "bob" }, "2026-12-06T10:05:00.000Z"),
    "Namelien onboarding v1\nnetwork: hedera:testnet\nkey: 02ab\naccount: new\nname: bob\nexpires: 2026-12-06T10:05:00.000Z",
  );
});

test("sends a signed request that verifies with the agent's key", async () => {
  const key = PrivateKey.generateECDSA();
  const reply = await onboard({
    lenderUrl: "https://lender.test",
    privateKey: key,
    request: { accountId: "0.0.4321", label: "bob" },
    now,
    fetcher: (async (url: URL, init: RequestInit) => {
      assert.equal(String(url), "https://lender.test/onboard");
      const body = JSON.parse(String(init.body));
      assert.equal(body.publicKey, key.publicKey.toStringRaw());
      assert.equal(body.accountId, "0.0.4321");
      assert.equal(body.label, "bob");
      assert.equal(body.expiresAt, "2026-12-06T10:05:00.000Z");
      const message = onboardMessage(body.publicKey, body, body.expiresAt);
      assert.ok(key.publicKey.verify(new TextEncoder().encode(message), Buffer.from(body.signature, "hex")));
      return new Response(JSON.stringify({ ...result, name: "bob.namelien.eth" }));
    }) as typeof fetch,
  });
  assert.equal(reply.name, "bob.namelien.eth");
});

test("retries a 502, a proxy timeout or a lost connection, but not a refusal", async () => {
  const key = PrivateKey.generateECDSA();
  const pauses: number[] = [];
  const replies = [
    () => new Response(JSON.stringify({ error: "Could not finish onboarding" }), { status: 502 }),
    () => new Response("<html>504 Gateway Time-out</html>", { status: 504 }),
    () => {
      throw new TypeError("fetch failed");
    },
    () => new Response(JSON.stringify(result)),
  ];
  const sent: string[] = [];
  const reply = await onboard({
    lenderUrl: "https://lender.test",
    privateKey: key,
    request: {},
    now,
    attempts: 4,
    pause: async ms => void pauses.push(ms),
    fetcher: (async (_url: URL, init: RequestInit) => {
      sent.push(String(init.body));
      return replies.shift()!();
    }) as typeof fetch,
  });
  assert.equal(reply.accountId, "0.0.4321");
  assert.deepEqual(pauses, [5_000, 10_000, 15_000]);
  assert.equal(sent.length, 4);

  let calls = 0;
  await assert.rejects(
    onboard({
      lenderUrl: "https://lender.test",
      privateKey: key,
      request: { label: "taken" },
      now,
      pause: async () => {},
      fetcher: (async () => {
        calls += 1;
        return new Response(JSON.stringify({ error: "taken.namelien.eth is taken" }), { status: 409 });
      }) as typeof fetch,
    }),
    /Onboarding failed \(409\): taken.namelien.eth is taken/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    onboard({
      lenderUrl: "https://lender.test",
      privateKey: key,
      request: {},
      now,
      pause: async () => {},
      fetcher: (async () => new Response("{}", { status: 502 })) as typeof fetch,
    }),
    /Onboarding failed \(502\)/,
  );
});

test("keeps the identity in a file only this user can read", async t => {
  const dir = await mkdtemp(join(tmpdir(), "namelien-identity-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "nested", "agent.json");
  assert.equal(await readIdentity(path), undefined);
  const identity = {
    network: "hedera:testnet" as const,
    privateKey: PrivateKey.generateECDSA().toStringRaw(),
    accountId: "0.0.4321",
    name: "bob.namelien.eth",
  };
  await writeIdentity(path, identity);
  assert.deepEqual(await readIdentity(path), identity);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(dir, "nested"))).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), identity);
  await writeFile(path, JSON.stringify({ ...identity, privateKey: "0x01" }));
  await assert.rejects(readIdentity(path), /not a Namelien agent identity/);
});
