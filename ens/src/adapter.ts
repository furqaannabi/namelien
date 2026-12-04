// Authenticated borrower adapter for the underwriting service (agents/).
//   GET /borrowers/:name  (adapter token)  -> ENS attestation + x402 settlement receipts
// Response contract: agents/README.md, "Authenticated borrower adapter".
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { Receipt } from "./settlements.ts";

export type Observation = {
  accountId: string;
  repaymentAccountId: string;
  paymentLocked: boolean;
  lockReference: string;
};
export type AdapterDeps = {
  observe(name: string): Promise<Observation | undefined>;
  // x402 settlements paid to these accounts in the revenue window (settlements.ts).
  receipts(payees: string[], now: number): Promise<Receipt[]>;
  adapterToken: string;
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

function send(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

export function createAdapter(deps: AdapterDeps) {
  const { adapterToken } = deps;
  if (adapterToken.length < 32) throw new Error("Use an adapter token of at least 32 characters");
  const now = deps.now ?? Date.now;

  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (req.method === "GET" && path === "/health") return send(res, 200, { status: "ok", network: "sepolia" });

      const match = /^\/borrowers\/([^/]+)$/.exec(path);
      if (req.method === "GET" && match) {
        if (!authorized(req, adapterToken)) return send(res, 401, { error: "Unauthorized" });
        const name = decodeURIComponent(match[1]);
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.namelien\.eth$/.test(name))
          throw new HttpError(404, "Not a namelien.eth borrower name");
        const observation = await deps.observe(name);
        if (!observation) throw new HttpError(404, "Borrower name is not issued");
        // Observed before reading receipts, so the timestamp never postdates the chain read.
        const at = now();
        const payees = [observation.accountId, observation.repaymentAccountId];
        const receipts = await deps.receipts(payees, at);
        return send(res, 200, {
          name,
          accountId: observation.accountId,
          repaymentAccountId: observation.repaymentAccountId,
          paymentLocked: observation.paymentLocked,
          lockReference: observation.paymentLocked ? observation.lockReference : "",
          observedAt: new Date(at).toISOString(),
          receipts,
        });
      }
      send(res, 404, { error: "Not found" });
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      console.error("[namelien-adapter] request failed:", error instanceof Error ? error.message.split("\n")[0] : error);
      // Fail closed: the underwriter treats any non-200 as "no evidence".
      send(res, 502, { error: "Could not read ENS or mirror state; try again" });
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  return server;
}
