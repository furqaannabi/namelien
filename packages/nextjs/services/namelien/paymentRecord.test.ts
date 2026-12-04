import assert from "node:assert/strict";
import { test } from "node:test";
import { PaymentRecordError, hederaAccountForEvmAddress, requirePayToName } from "~~/services/namelien/paymentRecord";

const BORROWER = "0.0.100";
const REPAYMENT = "0.0.200";

test("maps payment-record EVM addresses to Hedera account ids", async () => {
  const offline = (async () => assert.fail("long-zero addresses need no lookup")) as typeof fetch;
  assert.equal(await hederaAccountForEvmAddress("0x00000000000000000000000000000000000004d2", offline), "0.0.1234");
  const alias = "0x1111111111111111111111111111111111111111";
  const mirror = (async (input: URL) => {
    assert.equal(input.pathname, `/api/v1/accounts/${alias}`);
    return Response.json({ account: "0.0.4321" });
  }) as typeof fetch;
  assert.equal(await hederaAccountForEvmAddress(alias, mirror), "0.0.4321");
  const missing = (async () => new Response(null, { status: 404 })) as typeof fetch;
  await assert.rejects(hederaAccountForEvmAddress(alias, missing), PaymentRecordError);
});

test("a buyer paying by name only signs options that pay the name's current account", async () => {
  const resolve = async () => ({
    accountId: REPAYMENT,
    evmAddress: "0x0000000000000000000000000000000000000000" as const,
  });
  const challenge = { x402Version: 2, accepts: [{ payTo: BORROWER }, { payTo: REPAYMENT }] };
  assert.deepEqual((await requirePayToName(challenge, "bob.namelien.eth", resolve)).accepts, [{ payTo: REPAYMENT }]);
  await assert.rejects(
    requirePayToName({ x402Version: 2, accepts: [{ payTo: BORROWER }] }, "bob.namelien.eth", resolve),
    /asked for 0\.0\.100, but bob\.namelien\.eth's payment record says 0\.0\.200/,
  );
});
