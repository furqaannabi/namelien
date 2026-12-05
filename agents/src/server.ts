import { resolve } from "node:path";
import { account } from "./domain.ts";
import { LoanBook } from "./book.ts";
import { createExecutor } from "./hedera.ts";
import { createApi } from "./http.ts";
import { createAgents } from "./model.ts";
import { MirrorNode } from "./revenue.ts";
import { UnderwritingService } from "./service.ts";

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const apiToken = env("NAMELIEN_API_TOKEN");
const approvalToken = env("NAMELIEN_APPROVAL_TOKEN");
const lenderAccountId = account(env("NAMELIEN_LENDER_ACCOUNT_ID"));
const adapterToken = env("NAMELIEN_ADAPTER_TOKEN");
const adapterUrl = new URL(env("NAMELIEN_ADAPTER_URL"));
if (
  adapterUrl.protocol !== "https:" &&
  !(
    adapterUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(adapterUrl.hostname)
  )
)
  throw new Error("Adapter must use HTTPS or loopback HTTP");
env("OPENAI_API_KEY");
const executor = createExecutor(
  lenderAccountId,
  env("NAMELIEN_LENDER_PRIVATE_KEY"),
  env("NAMELIEN_HCS_TOPIC_ID"),
  process.env.NAMELIEN_HCS_SUBMIT_KEY,
);
const agents = createAgents();
const mirror = new MirrorNode();
const book = new LoanBook(
  resolve(process.env.NAMELIEN_BOOK_PATH ?? "data/book.json"),
);
const service = new UnderwritingService(book, {
  lenderAccountId,
  borrower: async (name) => {
    const url = new URL(adapterUrl);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/${encodeURIComponent(name)}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${adapterToken}` },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (!response.ok)
      throw new Error(`ENS adapter unavailable (${response.status})`);
    return response.json();
  },
  revenue: (borrower, now) => mirror.revenue(borrower, lenderAccountId, now),
  // Consensus nodes no longer answer balance queries; the mirror lags by seconds.
  balance: (after) => mirror.balance(lenderAccountId, after),
  underwrite: agents.underwrite,
  review: agents.review,
  prepareTransactionId: executor.prepareTransactionId,
  transfer: executor.transfer,
  audit: executor.audit,
  verifyPayment: (receipt, after) => mirror.payment(receipt, after),
  accountKey: (accountId) => mirror.accountKey(accountId),
});
const server = createApi(service, apiToken, approvalToken);
const port = Number(process.env.NAMELIEN_PORT ?? "4030");
if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid NAMELIEN_PORT");
await book.start();
server.listen(port, "127.0.0.1", () =>
  console.log(`[namelien] testnet underwriting API http://127.0.0.1:${port}`),
);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => {
      void book.close().finally(() => {
        executor.close();
        agents.close();
      });
    });
  });
}
