import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { timingSafeEqual } from "node:crypto";
import { amount, object, ServiceError, text } from "./domain.ts";
import { type UnderwritingService } from "./service.ts";

export const APPLICATIONS_PER_MINUTE = 30;

function authorized(req: IncomingMessage, token: string): boolean {
  const actual = Buffer.from(req.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function body(req: IncomingMessage): Promise<unknown> {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    throw new ServiceError(415, "Use application/json");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new ServiceError(413, "Request body too large");
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ServiceError(400, "Invalid JSON");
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

export function createApi(
  service: UnderwritingService,
  apiToken: string,
  approvalToken: string,
) {
  if (
    apiToken.length < 32 ||
    approvalToken.length < 32 ||
    apiToken === approvalToken
  )
    throw new Error(
      "Use different API and approval tokens, each at least 32 characters",
    );
  // POST /apply is public: cap it for everyone at once, before any signature
  // check, adapter read or mirror lookup.
  const applications = { windowStart: 0, count: 0 };
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (req.method === "GET" && path === "/health")
        return send(res, 200, { status: "ok", network: "hedera:testnet" });
      if (req.method === "POST" && path === "/apply") {
        const now = Date.now();
        if (now - applications.windowStart >= 60_000)
          Object.assign(applications, { windowStart: now, count: 0 });
        if (++applications.count > APPLICATIONS_PER_MINUTE)
          return send(res, 429, {
            error: "Too many applications; try again in a minute",
          });
        return send(res, 200, await service.apply(await body(req)));
      }
      const match =
        /^\/loans\/([a-zA-Z0-9][a-zA-Z0-9_-]{7,79})(?:\/(approve|execute|reconcile|repayments))?$/.exec(
          path,
        );
      const approving = req.method === "POST" && match?.[2] === "approve";
      if (!authorized(req, approving ? approvalToken : apiToken))
        return send(res, 401, { error: "Unauthorized" });
      if (req.method === "GET" && path === "/loans")
        return send(res, 200, service.list());
      if (req.method === "POST" && path === "/loans")
        return send(res, 200, await service.submit(await body(req)));
      if (match) {
        const [, id, action] = match;
        if (req.method === "GET" && !action) {
          const loan = service.list().loans.find((loan) => loan.id === id);
          if (!loan) throw new ServiceError(404, "Loan not found");
          return send(res, 200, loan);
        }
        if (req.method === "POST" && action === "approve") {
          const data = object(await body(req));
          return send(
            res,
            200,
            await service.approve(
              id,
              text(data.decisionHash, /^[0-9a-f]{64}$/, "decision hash"),
            ),
          );
        }
        if (req.method === "POST" && action === "execute")
          return send(res, 200, await service.executeApproved(id));
        if (req.method === "POST" && action === "reconcile")
          return send(res, 200, await service.reconcile(id));
        if (req.method === "POST" && action === "repayments") {
          const data = object(await body(req));
          return send(
            res,
            200,
            await service.repay(id, {
              transactionId: text(
                data.transactionId,
                /^.{1,100}$/,
                "transaction ID",
              ),
              amountTinybar: amount(data.amountTinybar),
            }),
          );
        }
      }
      send(res, 404, { error: "Not found" });
    } catch (error) {
      if (error instanceof ServiceError)
        send(res, error.status, { error: error.message });
      else {
        console.error(
          "[namelien] request failed",
          error instanceof Error ? error.name : "unknown",
        );
        send(res, 503, {
          error:
            "A dependency is unavailable; no new transfer will be retried automatically. Check the loan status.",
        });
      }
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}
