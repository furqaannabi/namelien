import assert from "node:assert/strict";
import { test } from "node:test";
import { createMirrorPreflightTransfer } from "../src/preflight.js";

const USDC = "0.0.429274";
const params = { payer: "0.0.300", payTo: "0.0.200", amount: "10000000", network: "hedera:testnet" };

// A fake mirror node: path (with query) -> JSON body, anything else 404.
function mirror(routes: Record<string, unknown>, seen: string[] = []) {
  return (async (input: URL) => {
    seen.push(input.toString());
    const key = input.pathname + input.search;
    return key in routes ? Response.json(routes[key]) : new Response("", { status: 404 });
  }) as typeof fetch;
}

test("HBAR: passes when the mirror balance covers the amount, fails with the shortfall otherwise", async () => {
  const seen: string[] = [];
  const rich = createMirrorPreflightTransfer(
    undefined,
    mirror({ "/api/v1/accounts/0.0.300?transactions=false": { balance: { balance: 10_000_000 } } }, seen),
  );
  assert.deepEqual(await rich({ ...params, asset: "0.0.0" }), { ok: true });
  assert.equal(seen[0], "https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.300?transactions=false");

  const poor = createMirrorPreflightTransfer(
    undefined,
    mirror({ "/api/v1/accounts/0.0.300?transactions=false": { balance: { balance: 9 } } }),
  );
  assert.deepEqual(await poor({ ...params, asset: "0.0.0" }), {
    ok: false,
    reason: "insufficient_balance",
    message: "payer has 9 tinybars, needs 10000000",
  });
  const missing = createMirrorPreflightTransfer(undefined, mirror({}));
  assert.equal((await missing({ ...params, asset: "0.0.0" })).reason, "insufficient_balance");
});

test("tokens: needs the payer's balance and a payee that is associated or has auto-association slots", async () => {
  const payer = { [`/api/v1/accounts/0.0.300/tokens?token.id=${USDC}`]: { tokens: [{ balance: 20_000_000 }] } };
  const associated = mirror({
    ...payer,
    [`/api/v1/accounts/0.0.200/tokens?token.id=${USDC}`]: { tokens: [{ balance: 0 }] },
  });
  assert.deepEqual(await createMirrorPreflightTransfer(undefined, associated)({ ...params, asset: USDC }), {
    ok: true,
  });

  const autoSlots = mirror({
    ...payer,
    "/api/v1/accounts/0.0.200?transactions=false": { max_automatic_token_associations: -1 },
  });
  assert.deepEqual(await createMirrorPreflightTransfer(undefined, autoSlots)({ ...params, asset: USDC }), { ok: true });

  const closed = mirror({
    ...payer,
    "/api/v1/accounts/0.0.200?transactions=false": { max_automatic_token_associations: 0 },
  });
  assert.equal(
    (await createMirrorPreflightTransfer(undefined, closed)({ ...params, asset: USDC })).reason,
    "pay_to_not_associated",
  );

  const empty = mirror({ [`/api/v1/accounts/0.0.300/tokens?token.id=${USDC}`]: { tokens: [] } });
  assert.equal(
    (await createMirrorPreflightTransfer(undefined, empty)({ ...params, asset: USDC })).reason,
    "insufficient_balance",
  );
});

test("mirror errors and bad input throw, so verify reports preflight_failed instead of passing", async () => {
  const down = (async () => new Response("", { status: 503 })) as typeof fetch;
  await assert.rejects(
    createMirrorPreflightTransfer(undefined, down)({ ...params, asset: "0.0.0" }),
    /Mirror node unavailable \(503\)/,
  );
  const check = createMirrorPreflightTransfer(undefined, mirror({}));
  await assert.rejects(check({ ...params, payer: "0.0.300/../x", asset: "0.0.0" }), /Invalid entity id/);
  await assert.rejects(check({ ...params, network: "hedera:previewnet", asset: "0.0.0" }), /No mirror node configured/);
});
