// Authenticated borrower adapter for the underwriting service (agents/).
//   GET  /borrowers/:name  (adapter token)   -> ENS attestation + settlement receipts
//   POST /receipts         (receipts token)  <- resource servers report x402 settlements
// Response contract: agents/README.md, "Authenticated borrower adapter".
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { InputError, parseReceipt, type ReceiptStore } from "./receipts.ts";

export type Observation = {
  accountId: string;
  repaymentAccountId: string;
  paymentLocked: boolean;
  lockReference: string;
};
export type AdapterDeps = {
  observe(name: string): Promise<Observation | undefined>;
  store: ReceiptStore;
  adapterToken: string;
  receiptsToken: string;
  now?: () => number;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function authorized(req: IncomingMessage, token: string): boolean {
  const actual = Buffer.from(req.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function json(req: IncomingMessage): Promise<unknown> {
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "Use application/json");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new HttpError(413, "Request body too large");
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

function send(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

export function createAdapter(deps: AdapterDeps) {
  const { adapterToken, receiptsToken } = deps;
  if (adapterToken.length < 32 || receiptsToken.length < 32 || adapterToken === receiptsToken)
    throw new Error("Use different adapter and receipts tokens, each at least 32 characters");
  const now = deps.now ?? Date.now;

  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (req.method === "GET" && path === "/health") return send(res, 200, { status: "ok", network: "sepolia" });

      if (req.method === "POST" && path === "/receipts") {
        if (!authorized(req, receiptsToken)) return send(res, 401, { error: "Unauthorized" });
        const result = await deps.store.add(parseReceipt(await json(req), now()));
        return send(res, result.created ? 201 : 200, result);
      }

      const match = /^\/borrowers\/([^/]+)$/.exec(path);
      if (req.method === "GET" && match) {
        if (!authorized(req, adapterToken)) return send(res, 401, { error: "Unauthorized" });
        const name = decodeURIComponent(match[1]);
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.namelien\.eth$/.test(name))
          throw new HttpError(404, "Not a namelien.eth borrower name");
        const observation = await deps.observe(name);
        if (!observation) throw new HttpError(404, "Borrower name is not issued");
        // Observed before reading receipts, so the timestamp never postdates the chain read.
        const observedAt = new Date(now()).toISOString();
        return send(res, 200, {
          name,
          accountId: observation.accountId,
          repaymentAccountId: observation.repaymentAccountId,
          paymentLocked: observation.paymentLocked,
          lockReference: observation.paymentLocked ? observation.lockReference : "",
          observedAt,
          receipts: deps.store.forBorrower(name, [observation.accountId, observation.repaymentAccountId], now()),
        });
      }
      send(res, 404, { error: "Not found" });
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      if (error instanceof InputError) return send(res, error.message.includes("already reported") ? 409 : 400, { error: error.message });
      console.error("[namelien-adapter] request failed:", error instanceof Error ? error.message.split("\n")[0] : error);
      // Fail closed: the underwriter treats any non-200 as "no evidence".
      send(res, 502, { error: "Could not read ENS state; try again" });
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  return server;
}
