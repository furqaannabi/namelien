// Runs the borrower adapter on 127.0.0.1 (default port 4031). Read-only on
// Sepolia and the Hedera mirror node: it needs no private key.
import { createAdapter, type Observation } from "../src/adapter.ts";
import { readBorrower } from "../src/borrower.ts";
import { readClient } from "../src/ensv2.ts";
import { DEFAULT_LOG_CHUNK, lockReference } from "../src/lockref.ts";
import { MIRROR_URL, settledReceipts } from "../src/settlements.ts";

// Read state a couple of blocks deep: confirmed, and visible on every node of
// a load-balanced public RPC.
const CONFIRMATIONS = 2n;

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} in ens/.env`);
  return value;
}

const client = readClient();
// The facilitator pays the fee of every x402 settlement, which is how receipts are found.
const facilitatorAccountId = env("NAMELIEN_FACILITATOR_ACCOUNT_ID");
if (!/^0\.0\.[1-9]\d{0,18}$/.test(facilitatorAccountId)) throw new Error("Invalid NAMELIEN_FACILITATOR_ACCOUNT_ID");
const mirrorUrl = process.env.HEDERA_MIRROR_URL?.trim() || MIRROR_URL;
// eth_getLogs block range for the lock check; 10 suits Alchemy's free tier.
const logChunkSetting = process.env.NAMELIEN_LOG_CHUNK_BLOCKS?.trim() || String(DEFAULT_LOG_CHUNK);
if (!/^\d{1,6}$/.test(logChunkSetting) || BigInt(logChunkSetting) < 1n || BigInt(logChunkSetting) > 100_000n)
  throw new Error("NAMELIEN_LOG_CHUNK_BLOCKS must be a whole number from 1 to 100000");
const logChunk = BigInt(logChunkSetting);

async function observe(name: string): Promise<Observation | undefined> {
  const at = (await client.getBlockNumber()) - CONFIRMATIONS;
  const state = await readBorrower(client, name, at);
  if (!state) return undefined;
  if (!state.accountId || !state.repaymentAccountId) throw new Error(`${name} has incomplete Hedera records`);
  const reference = await lockReference(client, state.resolver, at, logChunk);
  const paymentLocked = state.locked && reference !== undefined;
  if (!paymentLocked) console.warn(`[namelien-adapter] ${name} is not locked: ${state.lockProblems.join("; ") || "no lock transaction found"}`);
  return {
    accountId: state.accountId,
    repaymentAccountId: state.repaymentAccountId,
    paymentLocked,
    lockReference: reference ?? "",
  };
}

const server = createAdapter({
  observe,
  receipts: (payees, now) => settledReceipts(payees, { facilitatorAccountId, mirrorUrl, now }),
  adapterToken: env("NAMELIEN_ADAPTER_TOKEN"),
});
const port = Number(process.env.NAMELIEN_ADAPTER_PORT ?? "4031");
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Invalid NAMELIEN_ADAPTER_PORT");
server.listen(port, "127.0.0.1", () =>
  console.log(`[namelien-adapter] http://127.0.0.1:${port}/borrowers/<name>.namelien.eth`),
);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => server.close());
