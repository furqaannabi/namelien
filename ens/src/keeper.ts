// The ENS keeper: moves a borrower's payment route between its repayment
// account (locked) and its own account (released), so nobody runs
// set-payment-account by hand.
//
//   release: on a timer, once every loan under the name is repaid and the
//            repayment is on HCS (agents/README.md, "dashboard and ENS release")
//   lock:    POST /lock/<name> (keeper token), before a borrower applies again
//   onboard: POST /onboard (signed by the agent), a wallet and/or a name for an
//            agent, with nobody involved (src/onboard.ts)
//
// Everything here is pure or injected, so it is tested without a chain.
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { timingSafeEqual } from "node:crypto";
import { OnboardError } from "./onboard.ts";

export type KeeperLoan = {
  id: string;
  request: { borrowerName: string };
  status: string;
  outstandingTinybar: string;
  expiresAt?: string;
  transactionId?: string;
  // The adapter observation the underwriter decided on.
  context?: { borrower?: { repaymentAccountId?: string } };
};
export type KeeperEvent = {
  loanId: string;
  type: string;
  hcs?: { transactionId: string; sequenceNumber: string };
};
export type LoanBook = { loans: KeeperLoan[]; events: KeeperEvent[] };

// One name as ENS shows it now.
export type NameView = {
  name: string;
  accountId?: string; // eth.namelien.hedera-account: the borrower's own account
  routeAccountId?: string; // the Hedera address record: where customers pay
  savedRepaymentAccountId?: string; // eth.namelien.repayment-account
  // When the newest route or permission change was mined (ms since epoch).
  // Read from the chain, so a re-lock's hold survives a keeper restart.
  lastChangeAt?: number;
};

export type Decision =
  | { release: true; repaymentAccountId: string }
  | { release: false; reason: string };

// Loans that still owe, may still be sent, or wait for a person.
const OPEN = new Set([
  "needs_approval",
  "approved",
  "disbursing",
  "disbursed",
  "execution_unknown",
]);

export function releaseDecision(
  view: NameView,
  book: LoanBook,
  now = Date.now(),
): Decision {
  const route = view.routeAccountId;
  if (!route || !view.accountId)
    return { release: false, reason: "records incomplete" };
  if (route === view.accountId)
    return { release: false, reason: "already released" };
  const own = book.loans.filter((loan) => {
    if (loan.request.borrowerName !== view.name) return false;
    // Expired, unsent approvals cannot execute and must not hold a repaid name forever.
    const expired =
      ["needs_approval", "approved"].includes(loan.status) &&
      !loan.transactionId &&
      loan.expiresAt !== undefined &&
      Number.isFinite(Date.parse(loan.expiresAt)) &&
      Date.parse(loan.expiresAt) <= now;
    return !expired;
  });
  if (own.length === 0) return { release: false, reason: "no loans yet" };
  const open = own.find((loan) => OPEN.has(loan.status));
  if (open)
    return { release: false, reason: `loan ${open.id} is ${open.status}` };
  if (
    own.some(
      (loan) =>
        BigInt(loan.outstandingTinybar) > 0n &&
        loan.status !== "denied" &&
        loan.status !== "expired",
    )
  )
    return { release: false, reason: "a balance is still outstanding" };
  const repaid = own.filter((loan) => loan.status === "repaid");
  if (repaid.length === 0) return { release: false, reason: "nothing repaid" };
  const unaudited = repaid.find(
    (loan) =>
      !book.events.some(
        (event) =>
          event.loanId === loan.id && event.type === "repayment" && event.hcs,
      ),
  );
  if (unaudited)
    return {
      release: false,
      reason: `repayment of ${unaudited.id} is not on HCS yet`,
    };
  // The route must still be the one those loans were made against; anything
  // else means someone changed it by hand, so leave it to a person.
  const moved = repaid.find(
    (loan) => loan.context?.borrower?.repaymentAccountId !== route,
  );
  if (moved)
    return {
      release: false,
      reason: `route changed since ${moved.id}; release by hand`,
    };
  return { release: true, repaymentAccountId: route };
}

// Where a lock points the route: the saved repayment account, or, for names
// issued before that record existed, the current route if it isn't released.
export function lockTarget(view: NameView): string | undefined {
  if (
    view.savedRepaymentAccountId &&
    view.savedRepaymentAccountId !== view.accountId
  )
    return view.savedRepaymentAccountId;
  if (view.routeAccountId && view.routeAccountId !== view.accountId)
    return view.routeAccountId;
  return undefined;
}

// A name locked again keeps its lock this long, though its earlier loans are
// repaid: time to apply and be lent. Without it the next pass would release it.
export const RELOCK_HOLD_MS = 15 * 60_000;

export type RouteChange = { transactionHash: string; blockNumber: bigint };
export type KeeperDeps = {
  loans(): Promise<LoanBook>;
  readName(name: string): Promise<NameView | undefined>;
  // Points the route at `accountId`; with `saveRepayment`, also records it.
  setRoute(
    name: string,
    accountId: string,
    saveRepayment?: string,
  ): Promise<RouteChange>;
  keeperToken: string;
  // Gives an agent a wallet and/or a name (createOnboarding().onboard). Without
  // it, POST /onboard answers 404.
  onboard?: (body: unknown) => Promise<unknown>;
  log?: (line: string) => void;
  now?: () => number;
};

export type SweepResult = {
  name: string;
  released?: RouteChange;
  reason?: string;
  error?: string;
};

export function createKeeper(deps: KeeperDeps) {
  if (deps.keeperToken.length < 32)
    throw new Error("Use a keeper token of at least 32 characters");
  const log =
    deps.log ?? ((line: string) => console.log(`[namelien-keeper] ${line}`));
  const now = deps.now ?? Date.now;
  // When each name was last asked to lock through POST /lock. A lock that
  // writes is also on the chain (view.lastChangeAt); this covers a name that
  // was still locked, so the request wrote nothing.
  const lockedAt = new Map<string, number>();
  // One write at a time: sweeps and lock requests share one key and nonce.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  async function releaseIfDue(name: string): Promise<SweepResult> {
    return serial(async () => {
      // Re-read both sides right before writing, inside the queue.
      const [view, book] = await Promise.all([
        deps.readName(name),
        deps.loans(),
      ]);
      if (!view) return { name, reason: "not issued" };
      const decision = releaseDecision(view, book, now());
      if (!decision.release) return { name, reason: decision.reason };
      const lockedSince = Math.max(lockedAt.get(name) ?? -Infinity, view.lastChangeAt ?? -Infinity);
      const held = now() - lockedSince;
      if (held < RELOCK_HOLD_MS)
        return {
          name,
          reason: `locked ${Math.round(held / 1000)} s ago; held ${RELOCK_HOLD_MS / 60_000} min for a new loan`,
        };
      const change = await deps.setRoute(
        name,
        view.accountId!,
        decision.repaymentAccountId,
      );
      log(
        `released ${name}: route ${decision.repaymentAccountId} -> ${view.accountId} (sepolia:${change.transactionHash})`,
      );
      return { name, released: change };
    });
  }

  async function sweep(): Promise<SweepResult[]> {
    const book = await deps.loans();
    const names = [
      ...new Set(book.loans.map((loan) => loan.request.borrowerName)),
    ].sort();
    const results: SweepResult[] = [];
    for (const name of names) {
      try {
        results.push(await releaseIfDue(name));
      } catch (error) {
        const message =
          error instanceof Error ? error.message.split("\n")[0] : String(error);
        log(`could not release ${name}: ${message}`);
        results.push({ name, error: message });
      }
    }
    return results;
  }

  async function lock(name: string) {
    return serial(async () => {
      const view = await deps.readName(name);
      if (!view) throw new HttpError(404, "Borrower name is not issued");
      const target = lockTarget(view);
      if (!target)
        throw new HttpError(409, "No repayment account recorded for this name");
      if (view.routeAccountId === target) {
        lockedAt.set(name, now());
        return { name, repaymentAccountId: target, changed: false };
      }
      const change = await deps.setRoute(name, target);
      lockedAt.set(name, now());
      log(
        `locked ${name}: route ${view.routeAccountId} -> ${target} (sepolia:${change.transactionHash})`,
      );
      return {
        name,
        repaymentAccountId: target,
        changed: true,
        lockReference: `sepolia:${change.transactionHash}`,
        blockNumber: change.blockNumber.toString(),
      };
    });
  }

  const server = createServer(async (req, res) => {
    let path = "";
    try {
      path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (req.method === "GET" && path === "/health")
        return send(res, 200, { status: "ok" });
      const match = /^\/lock\/([^/]+)$/.exec(path);
      if (req.method === "POST" && match) {
        if (!authorized(req, deps.keeperToken))
          return send(res, 401, { error: "Unauthorized" });
        const name = decodeURIComponent(match[1]);
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.namelien\.eth$/.test(name))
          throw new HttpError(404, "Not a namelien.eth borrower name");
        return send(res, 200, await lock(name));
      }
      if (req.method === "POST" && path === "/onboard" && deps.onboard) {
        const body = await readJson(req);
        const onboard = deps.onboard;
        // Issuing a name writes with the same key and nonce as locks and releases.
        const result = await serial(() => onboard(body));
        return send(res, 200, result);
      }
      send(res, 404, { error: "Not found" });
    } catch (error) {
      if (error instanceof HttpError || error instanceof OnboardError)
        return send(res, error.status, { error: error.message });
      log(
        `${req.method} ${path} failed: ${error instanceof Error ? error.message.split("\n")[0] : error}`,
      );
      send(res, 502, {
        error: path === "/onboard" ? "Could not finish onboarding; send the request again" : "Could not change the name on Sepolia; try again",
      });
    }
  });
  // A lock waits for its Sepolia receipt.
  server.requestTimeout = 120_000;
  server.headersTimeout = 10_000;

  return { sweep, lock, server };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Onboarding requests are a few hundred bytes.
const MAX_BODY_BYTES = 4096;

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request too large");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Send a JSON body");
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
