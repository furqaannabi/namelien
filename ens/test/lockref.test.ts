import assert from "node:assert/strict";
import { test } from "node:test";
import type { PublicClient } from "viem";
import { HEDERA_COIN_TYPE } from "../src/ensv2.ts";
import { SCAN_START_BLOCK, lockReference } from "../src/lockref.ts";

const LOCK_TX = `0x${"ab".repeat(32)}` as const;
const LOCK_BLOCK = SCAN_START_BLOCK + 5n;

// A fake RPC with one route change; counts eth_getLogs calls and can fail once.
function fakeClient(failAtCall?: number) {
  const calls: Array<{ fromBlock: bigint; toBlock: bigint }> = [];
  const client = {
    async getLogs({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) {
      calls.push({ fromBlock, toBlock });
      if (calls.length === failAtCall) throw new Error("network dropped");
      if (LOCK_BLOCK < fromBlock || LOCK_BLOCK > toBlock) return [];
      return [
        {
          eventName: "AddressUpdated",
          args: { coinType: HEDERA_COIN_TYPE },
          blockNumber: LOCK_BLOCK,
          logIndex: 0,
          transactionHash: LOCK_TX,
        },
      ];
    },
  };
  return { client: client as unknown as PublicClient, calls };
}

// Each test uses its own resolver, since the cache is per resolver.
const resolver = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;

test("a head a few blocks behind reuses the cache instead of rescanning", async () => {
  const { client, calls } = fakeClient();
  const head = SCAN_START_BLOCK + 99n;
  assert.equal(await lockReference(client, resolver(1), head, 10n), `sepolia:${LOCK_TX}`);
  const scanned = calls.length;
  assert.equal(await lockReference(client, resolver(1), head - 2n, 10n), `sepolia:${LOCK_TX}`);
  assert.equal(calls.length, scanned);
});

test("a head far behind the cache rescans from the start", async () => {
  const { client, calls } = fakeClient();
  const head = SCAN_START_BLOCK + 199n;
  await lockReference(client, resolver(2), head, 10n);
  calls.length = 0;
  await lockReference(client, resolver(2), head - 100n, 10n);
  assert.equal(calls[0]?.fromBlock, SCAN_START_BLOCK);
});

test("a scan cut short by a network error resumes where it stopped", async () => {
  const { client, calls } = fakeClient(4);
  const head = SCAN_START_BLOCK + 99n;
  await assert.rejects(lockReference(client, resolver(3), head, 10n), /network dropped/);
  assert.equal(await lockReference(client, resolver(3), head, 10n), `sepolia:${LOCK_TX}`);
  assert.equal(calls[4]?.fromBlock, SCAN_START_BLOCK + 30n);
  assert.equal(calls.length, 11);
});
