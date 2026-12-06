import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PrivateKey, PublicKey } from "@hiero-ledger/sdk";
import { createKeeper } from "../src/keeper.ts";
import {
  createOnboarding,
  fileStore,
  ONBOARD_POLICY,
  onboardMessage,
  OnboardError,
  type OnboardDeps,
  type OnboardRequest,
  type OnboardState,
} from "../src/onboard.ts";

const NOW = Date.parse("2026-12-06T10:00:00Z");

type Agent = { key: PrivateKey; publicKey: string; evm: string };
function agent(): Agent {
  const key = PrivateKey.generateECDSA();
  const publicKey = key.publicKey.toStringRaw();
  return { key, publicKey, evm: `0x${key.publicKey.toEvmAddress()}` };
}

function signed(who: Agent, fields: Partial<Omit<OnboardRequest, "publicKey" | "signature">> = {}): OnboardRequest {
  const unsigned = {
    publicKey: who.publicKey,
    expiresAt: new Date(NOW + 5 * 60_000).toISOString(),
    ...fields,
  };
  const signature = Buffer.from(who.key.sign(new TextEncoder().encode(onboardMessage(unsigned)))).toString("hex");
  return { ...unsigned, signature };
}

/** Fake Hedera, Sepolia and storage, recording every paid action. */
function fakeWorld(options: { keys?: Record<string, string> } = {}) {
  let next = 9_000_000;
  const state: OnboardState = { agents: {}, days: {} };
  const owners = new Map<string, string>(); // label -> EVM owner
  const calls: string[] = [];
  const failures = { issueName: 0 };
  const deps: OnboardDeps = {
    verify: (publicKey, message, signature) => {
      try {
        return PublicKey.fromStringECDSA(publicKey).verify(message, signature);
      } catch {
        return false;
      }
    },
    evmAddress: (publicKey) => `0x${PublicKey.fromStringECDSA(publicKey).toEvmAddress()}`,
    accountKey: async (accountId) => options.keys?.[accountId],
    createWallet: async (publicKey, tinybar) => {
      calls.push(`wallet ${publicKey.slice(0, 8)} ${tinybar}`);
      return `0.0.${next++}`;
    },
    createRepaymentAccount: async () => {
      calls.push("repayment");
      return `0.0.${next++}`;
    },
    nameOwner: async (label) => owners.get(label),
    issueName: async ({ label, borrower, hederaAccount, repaymentAccount }) => {
      calls.push(`issue ${label} ${hederaAccount} ${repaymentAccount}`);
      owners.set(label, borrower);
      if (failures.issueName > 0) {
        failures.issueName -= 1;
        throw new Error("Sepolia receipt timed out"); // mined, but never saved
      }
      return { name: `${label}.namelien.eth`, transactionHash: `0x${"cd".repeat(32)}` };
    },
    load: async () => structuredClone(state),
    save: async (saved) => {
      Object.assign(state, structuredClone(saved));
    },
    now: () => NOW,
  };
  return { deps, state, owners, calls, failures, onboarding: createOnboarding(deps) };
}

async function rejects(promise: Promise<unknown>, status: number, message: RegExp) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof OnboardError, String(error));
    assert.equal(error.status, status);
    assert.match(error.message, message);
    return true;
  });
}

test("the signed text names the network, key, account, name and expiry", () => {
  assert.equal(
    onboardMessage({ publicKey: "02ab", label: "bob", expiresAt: "2026-12-06T10:05:00.000Z" }),
    [
      "Namelien onboarding v1",
      "network: hedera:testnet",
      "key: 02ab",
      "account: new",
      "name: bob",
      "expires: 2026-12-06T10:05:00.000Z",
    ].join("\n"),
  );
});

test("a new agent gets a funded wallet, then a locked name, and asking again changes nothing", async () => {
  const world = fakeWorld();
  const bob = agent();

  const wallet = await world.onboarding.onboard(signed(bob));
  assert.equal(wallet.walletCreated, true);
  assert.equal(wallet.nameCreated, false);
  assert.equal(wallet.evmAddress, bob.evm);
  assert.equal(wallet.name, undefined);
  assert.deepEqual(world.calls, [`wallet ${bob.publicKey.slice(0, 8)} ${ONBOARD_POLICY.starterTinybar}`]);

  const named = await world.onboarding.onboard(signed(bob, { accountId: wallet.accountId, label: "bob" }));
  // The account was created here, so its key is known without the mirror node.
  assert.equal(named.accountId, wallet.accountId);
  assert.equal(named.walletCreated, false);
  assert.equal(named.nameCreated, true);
  assert.equal(named.name, "bob.namelien.eth");
  assert.ok(named.repaymentAccountId && named.repaymentAccountId !== wallet.accountId);
  assert.equal(world.owners.get("bob"), bob.evm);

  const again = await world.onboarding.onboard(signed(bob, { label: "bob" }));
  assert.equal(again.nameCreated, false);
  assert.equal(again.name, "bob.namelien.eth");
  assert.equal(world.calls.length, 3, "no second wallet, repayment account or name");
  assert.deepEqual(world.state.days["2026-12-06"], { wallets: 1, names: 1 });
});

test("wallet and name in one request", async () => {
  const world = fakeWorld();
  const result = await world.onboarding.onboard(signed(agent(), { label: "carol" }));
  assert.equal(result.walletCreated, true);
  assert.equal(result.nameCreated, true);
  assert.equal(result.name, "carol.namelien.eth");
});

test("an agent with its own account must prove the account's key is its key", async () => {
  const dave = agent();
  const world = fakeWorld({ keys: { "0.0.5005": dave.publicKey, "0.0.6006": agent().publicKey } });
  const own = await world.onboarding.onboard(signed(dave, { accountId: "0.0.5005", label: "dave" }));
  assert.equal(own.walletCreated, false);
  assert.equal(own.accountId, "0.0.5005");
  assert.ok(!world.calls.some((call) => call.startsWith("wallet")));

  await rejects(world.onboarding.onboard(signed(agent(), { accountId: "0.0.6006" })), 403, /not this key/);
  await rejects(world.onboarding.onboard(signed(agent(), { accountId: "0.0.7007" })), 403, /not this key/);
  // This key is already on record with another account.
  await rejects(
    world.onboarding.onboard(signed(dave, { accountId: "0.0.6006" })),
    403,
    /not this key/,
  );
});

test("a key that onboarded with one account cannot switch to another", async () => {
  const erin = agent();
  const world = fakeWorld({ keys: { "0.0.5005": erin.publicKey, "0.0.5006": erin.publicKey } });
  await world.onboarding.onboard(signed(erin, { accountId: "0.0.5005" }));
  await rejects(world.onboarding.onboard(signed(erin, { accountId: "0.0.5006" })), 409, /already onboarded/);
});

test("rejects bad signatures, expired or long-lived requests and bad fields", async () => {
  const world = fakeWorld();
  const frank = agent();
  const good = signed(frank, { label: "frank" });

  await rejects(world.onboarding.onboard({ ...good, label: "mallory" }), 401, /signature/);
  await rejects(world.onboarding.onboard({ ...good, signature: signed(agent()).signature }), 401, /signature/);
  await rejects(
    world.onboarding.onboard(signed(frank, { expiresAt: new Date(NOW - 1000).toISOString() })),
    400,
    /expired/,
  );
  await rejects(
    world.onboarding.onboard(signed(frank, { expiresAt: new Date(NOW + 11 * 60_000).toISOString() })),
    400,
    /10 minutes/,
  );
  await rejects(world.onboarding.onboard(null), 400, /JSON object/);
  await rejects(world.onboarding.onboard([]), 400, /JSON object/);
  await rejects(world.onboarding.onboard({ ...good, publicKey: undefined }), 400, /Missing publicKey/);
  await rejects(world.onboarding.onboard({ ...good, publicKey: "04".repeat(33) }), 400, /Invalid publicKey/);
  await rejects(world.onboarding.onboard({ ...good, accountId: "0.0.0" }), 400, /Invalid accountId/);
  await rejects(world.onboarding.onboard({ ...good, label: "Bob" }), 400, /Invalid label/);
  await rejects(world.onboarding.onboard({ ...good, label: "bob.eth" }), 400, /Invalid label/);
  await rejects(world.onboarding.onboard(signed(frank, { label: "namelien" })), 400, /reserved/);
  await rejects(world.onboarding.onboard({ ...good, signature: "ab" }), 400, /Invalid signature/);
  assert.deepEqual(world.calls, [], "nothing paid for");
});

test("a name someone else holds is taken; one name per agent and per account", async () => {
  const world = fakeWorld();
  world.owners.set("grace", "0x2222222222222222222222222222222222222222");
  await rejects(world.onboarding.onboard(signed(agent(), { label: "grace" })), 409, /taken/);

  const heidi = agent();
  await world.onboarding.onboard(signed(heidi, { label: "heidi" }));
  await rejects(world.onboarding.onboard(signed(heidi, { label: "heidi2" })), 409, /already has heidi\.namelien\.eth/);
  assert.equal(world.calls.filter((call) => call.startsWith("issue")).length, 1);
});

test("a request that failed after the name was mined finishes on retry without issuing twice", async () => {
  const world = fakeWorld();
  const ivan = agent();
  world.failures.issueName = 1;
  await assert.rejects(world.onboarding.onboard(signed(ivan, { label: "ivan" })), /timed out/);
  // The wallet and repayment account were saved before the failure.
  const saved = world.state.agents[ivan.publicKey];
  assert.ok(saved.accountId && saved.repaymentAccountId);
  assert.equal(saved.name, undefined);

  const retry = await world.onboarding.onboard(signed(ivan, { label: "ivan" }));
  assert.equal(retry.name, "ivan.namelien.eth");
  assert.equal(retry.accountId, saved.accountId);
  assert.equal(retry.repaymentAccountId, saved.repaymentAccountId);
  assert.deepEqual(
    world.calls.map((call) => call.split(" ")[0]),
    ["wallet", "repayment", "issue"],
    "one wallet, one repayment account, one name",
  );
});

test("daily caps stop new wallets and names, not agents that already have them", async () => {
  const world = fakeWorld();
  world.state.days["2026-12-06"] = { wallets: ONBOARD_POLICY.walletsPerDay, names: ONBOARD_POLICY.namesPerDay };
  await rejects(world.onboarding.onboard(signed(agent())), 429, /wallets/);

  const judy = agent();
  const world2 = fakeWorld({ keys: { "0.0.5005": judy.publicKey } });
  world2.state.days["2026-12-06"] = { wallets: 0, names: ONBOARD_POLICY.namesPerDay };
  await rejects(world2.onboarding.onboard(signed(judy, { accountId: "0.0.5005", label: "judy" })), 429, /names/);
  assert.deepEqual(world2.calls, []);
});

test("the file store starts empty and keeps what it saves", async () => {
  const dir = await mkdtemp(join(tmpdir(), "namelien-onboard-"));
  try {
    const store = fileStore(join(dir, "nested", "onboard.json"));
    assert.deepEqual(await store.load(), { agents: {}, days: {} });
    const state: OnboardState = { agents: { "02ab": { accountId: "0.0.1" } }, days: { "2026-12-06": { wallets: 1, names: 0 } } };
    await store.save(state);
    assert.deepEqual(await store.load(), state);
    assert.deepEqual(JSON.parse(await readFile(join(dir, "nested", "onboard.json"), "utf8")), state);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("POST /onboard on the keeper: no token needed, signed body, size and JSON checks", async () => {
  const world = fakeWorld();
  const keeper = createKeeper({
    keeperToken: "k".repeat(40),
    log: () => {},
    loans: async () => ({ loans: [], events: [] }),
    readName: async () => undefined,
    setRoute: async () => {
      throw new Error("unused");
    },
    onboard: world.onboarding.onboard,
  });
  keeper.server.listen(0, "127.0.0.1");
  await new Promise((resolve) => keeper.server.once("listening", resolve));
  const { port } = keeper.server.address() as AddressInfo;
  const post = (body: string) =>
    fetch(`http://127.0.0.1:${port}/onboard`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  try {
    const ok = await post(JSON.stringify(signed(agent(), { label: "kim" })));
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).name, "kim.namelien.eth");

    assert.equal((await post("{not json")).status, 400);
    assert.equal((await post(JSON.stringify({ pad: "x".repeat(5000) }))).status, 413);
    const bad = await post(JSON.stringify({ ...signed(agent()), label: "x" }));
    assert.equal(bad.status, 401);
    assert.match((await bad.json()).error, /signature/);

    world.failures.issueName = 1;
    const failed = await post(JSON.stringify(signed(agent(), { label: "lee" })));
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).error, /onboarding/);
  } finally {
    keeper.server.close();
  }
});

test("without onboarding configured, POST /onboard is not found", async () => {
  const keeper = createKeeper({
    keeperToken: "k".repeat(40),
    log: () => {},
    loans: async () => ({ loans: [], events: [] }),
    readName: async () => undefined,
    setRoute: async () => {
      throw new Error("unused");
    },
  });
  keeper.server.listen(0, "127.0.0.1");
  await new Promise((resolve) => keeper.server.once("listening", resolve));
  const { port } = keeper.server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/onboard`, { method: "POST", body: "{}" });
    assert.equal(response.status, 404);
  } finally {
    keeper.server.close();
  }
});

