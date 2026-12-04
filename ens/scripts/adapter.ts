// Runs the borrower adapter on 127.0.0.1 (default port 4031). Read-only on
// Sepolia: it needs no private key.
import { resolve } from "node:path";
import { createAdapter, type Observation } from "../src/adapter.ts";
import { readBorrower } from "../src/borrower.ts";
import { readClient } from "../src/ensv2.ts";
import { lockReference } from "../src/lockref.ts";
import { ReceiptStore } from "../src/receipts.ts";

// Read state a couple of blocks deep: confirmed, and visible on every node of
// a load-balanced public RPC.
const CONFIRMATIONS = 2n;

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} in ens/.env`);
  return value;
}

const client = readClient();
const store = new ReceiptStore(resolve(process.env.NAMELIEN_RECEIPTS_PATH ?? "data/receipts.jsonl"));
await store.load();

async function observe(name: string): Promise<Observation | undefined> {
  const at = (await client.getBlockNumber()) - CONFIRMATIONS;
  const state = await readBorrower(client, name, at);
  if (!state) return undefined;
  if (!state.accountId || !state.repaymentAccountId) throw new Error(`${name} has incomplete Hedera records`);
  const reference = await lockReference(client, state.resolver, at);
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
  store,
  adapterToken: env("NAMELIEN_ADAPTER_TOKEN"),
  receiptsToken: env("NAMELIEN_RECEIPTS_TOKEN"),
});
const port = Number(process.env.NAMELIEN_ADAPTER_PORT ?? "4031");
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Invalid NAMELIEN_ADAPTER_PORT");
server.listen(port, "127.0.0.1", () =>
  console.log(`[namelien-adapter] http://127.0.0.1:${port}/borrowers/<name>.namelien.eth`),
);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => server.close());
