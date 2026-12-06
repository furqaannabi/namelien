import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AccountId,
  Client,
  PrecheckStatusError,
  PrivateKey,
  ReceiptStatusError,
  TransactionId,
} from "@hiero-ledger/sdk";
import { account, object, transactionId } from "./domain.ts";
import { type Loan } from "./book.ts";
import { MirrorNode } from "./revenue.ts";
import {
  onboardedAgents,
  SWEEP_POLICY,
  Sweeper,
  SweepStore,
  sweepTransfer,
  type Sweep,
} from "./sweep.ts";

// Furqaan's repayment sweep: a separate process holding only the repayment
// accounts' key. It reads open loans from the underwriting API, moves what
// customers paid into each repayment account, and reports the lender's share
// back through POST /loans/:id/repayments. Run with --once for a single pass.

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function loopbackOrHttps(value: string): URL {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    throw new Error("Underwriting API must use HTTPS or loopback HTTP");
  return url;
}

const apiUrl = loopbackOrHttps(
  process.env.NAMELIEN_API_URL ?? "http://127.0.0.1:4030",
);
const apiToken = env("NAMELIEN_API_TOKEN");
const lenderAccountId = account(env("NAMELIEN_LENDER_ACCOUNT_ID"));
const repaymentKey = PrivateKey.fromStringECDSA(
  env("NAMELIEN_REPAYMENT_PRIVATE_KEY"),
);
const shareBps = BigInt(process.env.NAMELIEN_SWEEP_SHARE_BPS ?? "5000");
const intervalMs =
  Number(process.env.NAMELIEN_SWEEP_INTERVAL_SECONDS ?? "30") * 1000;
if (!Number.isSafeInteger(intervalMs) || intervalMs < 5000)
  throw new Error("NAMELIEN_SWEEP_INTERVAL_SECONDS must be at least 5");
const mirror = new URL(
  process.env.NAMELIEN_MIRROR_URL ?? "https://testnet.mirrornode.hedera.com",
);

// No operator: every sweep carries a fixed transaction ID paid for by its
// repayment account, so the only signature is the repayment key.
const client = Client.forTestnet().setMaxAttempts(3).setRequestTimeout(15000);

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(new URL(path, apiUrl), {
    ...init,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (response.status === 401)
    throw new Error("Underwriting API rejected NAMELIEN_API_TOKEN");
  return response;
}

// The keeper's onboarding state, on the same host. A missing file means no
// agent has been onboarded with a name yet.
const onboardStatePath = resolve(
  process.env.NAMELIEN_ONBOARD_STATE_PATH ??
    fileURLToPath(new URL("../../ens/data/onboard.json", import.meta.url)),
);

const store = new SweepStore(
  resolve(process.env.NAMELIEN_SWEEP_STATE_PATH ?? "data/sweeps.json"),
);
const sweeper = new Sweeper(
  store,
  {
    lenderAccountId,
    loans: async () => {
      const response = await api("/loans");
      if (!response.ok)
        throw new Error(`Underwriting API unavailable (${response.status})`);
      const loans = object(await response.json()).loans;
      if (!Array.isArray(loans)) throw new Error("Invalid loan list");
      return loans as Loan[];
    },
    // Consensus nodes no longer serve balance queries, so read the mirror.
    balance: async (accountId) => {
      const data = await new MirrorNode(mirror.toString()).get(
        `/api/v1/accounts/${account(accountId)}?transactions=false`,
      );
      const balance = object(data.balance);
      if (!Number.isSafeInteger(balance.balance) || Number(balance.balance) < 0)
        throw new Error("Mirror node returned an invalid balance");
      if (
        typeof balance.timestamp !== "string" ||
        !/^\d+\.\d{1,9}$/.test(balance.timestamp)
      )
        throw new Error("Mirror node returned an invalid balance timestamp");
      return {
        tinybar: String(balance.balance),
        asOf: Math.floor(Number(balance.timestamp) * 1000),
      };
    },
    onboarded: async () => {
      try {
        return onboardedAgents(
          JSON.parse(await readFile(onboardStatePath, "utf8")),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
    },
    prepareTransactionId: (payer) =>
      TransactionId.generate(AccountId.fromString(payer)).toString(),
    transfer: async (sweep: Sweep) => {
      try {
        const tx = await sweepTransfer(sweep, lenderAccountId)
          .freezeWith(client)
          .sign(repaymentKey);
        await (await tx.execute(client)).getReceipt(client);
        return "success";
      } catch (error) {
        // Both mean the network gave a final answer and the funds did not move.
        if (
          error instanceof PrecheckStatusError ||
          error instanceof ReceiptStatusError
        )
          return "failed";
        throw error;
      }
    },
    lookup: async (id) => {
      const response = await fetch(
        new URL(`/api/v1/transactions/${transactionId(id)}`, mirror),
        { signal: AbortSignal.timeout(15000), redirect: "error" },
      );
      if (response.status === 404) return "missing";
      if (!response.ok)
        throw new Error(`Mirror node unavailable (${response.status})`);
      const found = object(await response.json()).transactions;
      const tx = Array.isArray(found)
        ? found
            .map(object)
            .find((tx) => tx.nonce === 0 && tx.scheduled !== true)
        : undefined;
      if (!tx) return "missing";
      return tx.result === "SUCCESS" ? "success" : "failed";
    },
    credit: async (sweep) => {
      const response = await api(`/loans/${sweep.loanId}/repayments`, {
        method: "POST",
        body: JSON.stringify({
          transactionId: sweep.transactionId,
          amountTinybar: sweep.lenderTinybar,
        }),
      });
      if (response.ok) return "credited";
      // 422 means the mirror has not caught up with the sweep yet.
      if (response.status === 422 || response.status >= 500) return "retry";
      return "rejected";
    },
  },
  { ...SWEEP_POLICY, shareBps },
);

await store.start();
let stopping = false;
let timer: NodeJS.Timeout | undefined;
const shutdown = async () => {
  stopping = true;
  clearTimeout(timer);
  await store.close();
  client.close();
};

async function loop(): Promise<void> {
  try {
    for (const sweep of await sweeper.tick())
      console.log(
        `[namelien-sweep] ${sweep.status} ${sweep.transactionId}: lender ${sweep.lenderTinybar}, borrower ${sweep.borrowerTinybar} tinybar`,
      );
  } catch (error) {
    console.error(
      "[namelien-sweep] pass failed:",
      error instanceof Error ? error.message : error,
    );
  }
  if (!stopping) timer = setTimeout(loop, intervalMs);
}

if (process.argv.includes("--once")) {
  stopping = true;
  await loop();
  await shutdown();
} else {
  console.log(
    `[namelien-sweep] sweeping every ${intervalMs / 1000}s, keeping ${shareBps} bps for open loans`,
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => void shutdown());
  await loop();
}
