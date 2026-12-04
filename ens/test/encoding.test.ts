import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accountFromLongZero,
  dnsEncode,
  HEDERA_COIN_TYPE,
  longZeroAddress,
  nativeAssetPreference,
} from "../src/ensv2.ts";

test("DNS-encodes names for ENSv2 resolver setters", () => {
  assert.equal(dnsEncode("bob.namelien.eth"), "0x03626f62086e616d656c69656e0365746800");
  assert.throws(() => dnsEncode("Bob.namelien.eth"));
  assert.throws(() => dnsEncode("bob..eth"));
});

test("Hedera account IDs round-trip through long-zero EVM addresses", () => {
  assert.equal(longZeroAddress("0.0.1234"), "0x00000000000000000000000000000000000004d2");
  assert.equal(accountFromLongZero("0x00000000000000000000000000000000000004d2"), "0.0.1234");
  assert.equal(accountFromLongZero("0xB146ea5a84Bfc52A44d35F3334BE7A40B5900f36"), undefined);
  assert.throws(() => longZeroAddress("0.0.0"));
  assert.throws(() => longZeroAddress("1.0.5"));
});

test("ENSIP-31 native asset entries match the spec's Ethereum example", () => {
  assert.equal(nativeAssetPreference(1), "0x00010000010100");
  assert.equal(nativeAssetPreference(296), "0x0001000002012800");
});

test("Hedera testnet uses the ENSIP-11 EVM coin type", () => {
  assert.equal(HEDERA_COIN_TYPE, 2147483944n);
});
