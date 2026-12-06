import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Hbar, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { account, amount, object, text, transactionId } from "./domain.ts";
import { type Loan } from "./book.ts";
import { sdkTransactionId } from "./hedera.ts";

// Customers pay a borrower's repayment account (named by its ENS payment
// record). The sweep moves what arrived there: the lender's share of each
// inflow, capped at what the open loan still owes, and the rest to the
// borrower. The repayment account pays the fee, so the lender's net credit in
// the transaction is exactly the share the underwriting service is told about.

export type SweepPolicy = {
  shareBps: bigint;
  reserveTinybar: bigint;
  minSweepTinybar: bigint;
  settleWindowMs: number;
};

export const SWEEP_POLICY: SweepPolicy = Object.freeze({
  shareBps: 5000n,
  reserveTinybar: 5_000_000n,
  minSweepTinybar: 1_000_000n,
  // A transaction is valid for at most 180 seconds after its start, so one
  // the mirror still has not seen after this window can never execute.
  settleWindowMs: 10 * 60_000,
});

export const SWEEP_MAX_FEE_TINYBAR = 1_000_000n;

export type SweepTarget = {
  repaymentAccountId: string;
  borrowerName: string;
  borrowerAccountId: string;
  loan?: { id: string; outstandingTinybar: string };
  hold?: string;
};

export type SweepPlan = {
  repaymentAccountId: string;
  borrowerAccountId: string;
  loanId?: string;
  lenderTinybar: string;
  borrowerTinybar: string;
};

// pending: intent saved before broadcast, outcome unknown.
// settled: on the ledger; still owed a repayment callback when it has a loanId.
// credited: the underwriting service accepted the repayment.
// failed: never executed or failed at consensus, so the funds did not move.
// rejected: settled, but the underwriting service refused the credit.
export type SweepStatus =
  | "pending"
  | "settled"
  | "credited"
  | "failed"
  | "rejected";

export type Sweep = SweepPlan & {
  transactionId: string;
  status: SweepStatus;
  createdAt: string;
  // By this time the outcome had reached consensus.
  resolvedAt?: string;
  error?: string;
};

export type SweepState = { version: 1; sweeps: Record<string, Sweep> };

const FUNDED = new Set([
  "disbursing",
  "disbursed",
  "execution_unknown",
  "repaid",
]);
const UNCERTAIN = new Set(["disbursing", "execution_unknown"]);

const started = (loan: Loan) =>
  Date.parse(loan.disbursementStartedAt ?? loan.createdAt);

export function sweepTargets(
  loans: Loan[],
  lenderAccountId: string,
): SweepTarget[] {
  const groups = new Map<string, Loan[]>();
  for (const loan of loans) {
    if (!FUNDED.has(loan.status)) continue;
    const id = account(loan.context.borrower.repaymentAccountId);
    groups.set(id, [...(groups.get(id) ?? []), loan]);
  }
  return [...groups].map(([repaymentAccountId, group]) => {
    const byAge = [...group].sort((a, b) => started(a) - started(b));
    const latest = byAge[byAge.length - 1];
    const open = byAge.find(
      (loan) =>
        loan.status === "disbursed" && BigInt(loan.outstandingTinybar) > 0n,
    );
    const target: SweepTarget = {
      repaymentAccountId,
      borrowerName: latest.request.borrowerName,
      borrowerAccountId: account(latest.context.borrower.accountId),
      ...(open && {
        loan: {
          id: open.id,
          outstandingTinybar: amount(open.outstandingTinybar),
        },
      }),
    };
    const accounts = [
      lenderAccountId,
      repaymentAccountId,
      target.borrowerAccountId,
    ];
    if (new Set(accounts).size !== accounts.length)
      target.hold = "lender, repayment and borrower accounts must be distinct";
    else if (new Set(group.map((loan) => loan.request.borrowerName)).size > 1)
      target.hold = "repayment account is shared by several borrowers";
    else if (group.some((loan) => UNCERTAIN.has(loan.status)))
      target.hold = "a disbursement is unconfirmed";
    return target;
  });
}

// An agent the keeper onboarded with a locked name (ens/data/onboard.json).
// Customers who pay the name pay its repayment account from the start, before
// any loan, so the sweep must forward that revenue too.
export type OnboardedAgent = {
  name: string;
  accountId: string;
  repaymentAccountId: string;
};

// Records still being set up (no name or repayment account yet) are skipped.
export function onboardedAgents(state: unknown): OnboardedAgent[] {
  return Object.values(object(object(state).agents ?? {})).flatMap((value) => {
    const record = object(value);
    if (record.name === undefined || record.repaymentAccountId === undefined)
      return [];
    return [
      {
        name: text(record.name, /^[a-z0-9-]{1,63}\.namelien\.eth$/, "name"),
        accountId: account(record.accountId),
        repaymentAccountId: account(record.repaymentAccountId),
      },
    ];
  });
}

// Accounts a loan already covers keep the loan's rules; the rest have nothing
// owed, so everything above the reserve goes to the agent.
export function onboardedTargets(
  agents: OnboardedAgent[],
  covered: SweepTarget[],
  lenderAccountId: string,
): SweepTarget[] {
  const taken = new Set(covered.map((target) => target.repaymentAccountId));
  const groups = new Map<string, OnboardedAgent[]>();
  for (const agent of agents) {
    if (taken.has(agent.repaymentAccountId)) continue;
    const id = agent.repaymentAccountId;
    groups.set(id, [...(groups.get(id) ?? []), agent]);
  }
  return [...groups].map(([repaymentAccountId, group]) => {
    const target: SweepTarget = {
      repaymentAccountId,
      borrowerName: group[0].name,
      borrowerAccountId: group[0].accountId,
    };
    const accounts = [
      lenderAccountId,
      repaymentAccountId,
      target.borrowerAccountId,
    ];
    if (new Set(accounts).size !== accounts.length)
      target.hold = "lender, repayment and borrower accounts must be distinct";
    else if (group.length > 1)
      target.hold = "repayment account is shared by several borrowers";
    return target;
  });
}

export function planSweep(
  target: SweepTarget,
  balanceTinybar: string,
  policy: SweepPolicy = SWEEP_POLICY,
): SweepPlan | undefined {
  if (target.hold) return undefined;
  const available = BigInt(amount(balanceTinybar)) - policy.reserveTinybar;
  if (available < policy.minSweepTinybar) return undefined;
  const owed = target.loan ? BigInt(target.loan.outstandingTinybar) : 0n;
  const share = (available * policy.shareBps + 9_999n) / 10_000n;
  const lender = share < owed ? share : owed;
  return {
    repaymentAccountId: target.repaymentAccountId,
    borrowerAccountId: target.borrowerAccountId,
    ...(lender > 0n && { loanId: target.loan!.id }),
    lenderTinybar: lender.toString(),
    borrowerTinybar: (available - lender).toString(),
  };
}

export function sweepTransfer(
  sweep: Sweep,
  lenderAccountId: string,
): TransferTransaction {
  const id = TransactionId.fromString(sdkTransactionId(sweep.transactionId));
  if (id.accountId?.toString() !== sweep.repaymentAccountId)
    throw new Error("A sweep must be paid for by its repayment account");
  const lender = BigInt(amount(sweep.lenderTinybar));
  const borrower = BigInt(amount(sweep.borrowerTinybar));
  const memo = sweep.loanId
    ? createHash("sha256").update(sweep.loanId).digest("hex").slice(0, 32)
    : "forward";
  const tx = new TransferTransaction()
    .setTransactionId(id)
    .setRegenerateTransactionId(false)
    .setMaxTransactionFee(Hbar.fromTinybars(SWEEP_MAX_FEE_TINYBAR.toString()))
    .setTransactionMemo(`namelien-sweep:${memo}`)
    .addHbarTransfer(
      account(sweep.repaymentAccountId),
      Hbar.fromTinybars(`-${lender + borrower}`),
    );
  if (lender > 0n)
    tx.addHbarTransfer(
      account(lenderAccountId),
      Hbar.fromTinybars(lender.toString()),
    );
  if (borrower > 0n)
    tx.addHbarTransfer(
      account(sweep.borrowerAccountId),
      Hbar.fromTinybars(borrower.toString()),
    );
  return tx;
}

export type SweepDeps = {
  lenderAccountId: string;
  loans(): Promise<Loan[]>;
  // Agents onboarded with a name; their repayment accounts may have no loan yet.
  onboarded?(): Promise<OnboardedAgent[]>;
  // Mirror balance and the consensus time (ms) it reflects; it lags by seconds.
  balance(accountId: string): Promise<{ tinybar: string; asOf: number }>;
  prepareTransactionId(payerAccountId: string): string;
  // Resolves on a consensus outcome; throws when the outcome is unknown.
  transfer(sweep: Sweep): Promise<"success" | "failed">;
  lookup(transactionId: string): Promise<"success" | "failed" | "missing">;
  credit(sweep: Sweep): Promise<"credited" | "rejected" | "retry">;
  now?: () => number;
  log?: (message: string) => void;
};

export type SweepStorage = { state: SweepState; save(): Promise<void> };

export class Sweeper {
  store: SweepStorage;
  deps: SweepDeps;
  policy: SweepPolicy;
  constructor(store: SweepStorage, deps: SweepDeps, policy = SWEEP_POLICY) {
    if (policy.shareBps < 0n || policy.shareBps > 10_000n)
      throw new Error("Sweep share must be between 0 and 10000 basis points");
    if (policy.reserveTinybar < SWEEP_MAX_FEE_TINYBAR)
      throw new Error("Sweep reserve must cover the maximum transaction fee");
    this.store = store;
    this.deps = deps;
    this.policy = policy;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private log(message: string): void {
    (this.deps.log ?? console.log)(`[namelien-sweep] ${message}`);
  }

  private unresolved(sweep: Sweep): boolean {
    return (
      sweep.status === "pending" ||
      (sweep.status === "settled" && sweep.loanId !== undefined)
    );
  }

  async tick(): Promise<Sweep[]> {
    const sweeps = Object.values(this.store.state.sweeps);
    for (const sweep of sweeps.filter((sweep) => this.unresolved(sweep))) {
      try {
        await this.resolve(sweep);
      } catch (error) {
        this.log(`${sweep.transactionId}: ${message(error)}`);
      }
    }
    const busy = new Set(
      Object.values(this.store.state.sweeps)
        .filter((sweep) => this.unresolved(sweep))
        .map((sweep) => sweep.repaymentAccountId),
    );
    const created: Sweep[] = [];
    for (const target of await this.targets()) {
      if (target.hold) {
        this.log(`${target.borrowerName}: holding funds, ${target.hold}`);
        continue;
      }
      if (busy.has(target.repaymentAccountId)) continue;
      try {
        const balance = await this.deps.balance(target.repaymentAccountId);
        if (balance.asOf < this.lastResolved(target.repaymentAccountId)) {
          this.log(
            `${target.borrowerName}: waiting for the mirror to show the last sweep`,
          );
          continue;
        }
        const plan = planSweep(target, balance.tinybar, this.policy);
        if (plan) created.push(await this.execute(plan));
      } catch (error) {
        this.log(`${target.borrowerName}: ${message(error)}`);
      }
    }
    return created;
  }

  private async targets(): Promise<SweepTarget[]> {
    const lender = this.deps.lenderAccountId;
    const targets = sweepTargets(await this.deps.loans(), lender);
    if (!this.deps.onboarded) return targets;
    try {
      const agents = await this.deps.onboarded();
      return [...targets, ...onboardedTargets(agents, targets, lender)];
    } catch (error) {
      this.log(`onboarding state: ${message(error)}`);
      return targets;
    }
  }

  // A balance older than the last sweep's outcome would count money already moved.
  private lastResolved(repaymentAccountId: string): number {
    return Math.max(
      0,
      ...Object.values(this.store.state.sweeps)
        .filter((sweep) => sweep.repaymentAccountId === repaymentAccountId)
        .map((sweep) => Date.parse(sweep.resolvedAt ?? ""))
        .filter(Number.isFinite),
    );
  }

  private async execute(plan: SweepPlan): Promise<Sweep> {
    const sweep: Sweep = {
      ...plan,
      transactionId: transactionId(
        this.deps.prepareTransactionId(plan.repaymentAccountId),
      ),
      status: "pending",
      createdAt: new Date(this.now()).toISOString(),
    };
    this.store.state.sweeps[sweep.transactionId] = sweep;
    await this.store.save();
    try {
      sweep.status =
        (await this.deps.transfer(structuredClone(sweep))) === "success"
          ? "settled"
          : "failed";
      sweep.resolvedAt = new Date(this.now()).toISOString();
    } catch (error) {
      this.log(`${sweep.transactionId}: outcome unknown, ${message(error)}`);
      return structuredClone(sweep);
    }
    await this.store.save();
    if (sweep.status === "settled" && sweep.loanId) await this.credit(sweep);
    return structuredClone(sweep);
  }

  private async resolve(sweep: Sweep): Promise<void> {
    if (sweep.status === "pending") {
      const seen = await this.deps.lookup(sweep.transactionId);
      if (seen === "missing") {
        if (
          this.now() - Date.parse(sweep.createdAt) <
          this.policy.settleWindowMs
        )
          return;
        sweep.status = "failed";
        sweep.error = "Never reached consensus";
      } else sweep.status = seen === "success" ? "settled" : "failed";
      sweep.resolvedAt = new Date(this.now()).toISOString();
      await this.store.save();
    }
    if (sweep.status === "settled" && sweep.loanId) await this.credit(sweep);
  }

  private async credit(sweep: Sweep): Promise<void> {
    const result = await this.deps.credit(structuredClone(sweep));
    if (result === "retry") return;
    sweep.status = result;
    if (result === "rejected")
      this.log(
        `${sweep.transactionId}: underwriting refused ${sweep.lenderTinybar} tinybar for ${sweep.loanId}; resolve by hand`,
      );
    await this.store.save();
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// One process owns the sweep state, like the loan book: an exclusive lock
// file plus atomic, fsynced replacement of the JSON state.
export class SweepStore implements SweepStorage {
  state: SweepState = { version: 1, sweeps: {} };
  path: string;
  private lockPath: string;
  private lock: Awaited<ReturnType<typeof open>> | undefined;
  constructor(path: string) {
    this.path = path;
    this.lockPath = join(dirname(path), "sweeper.lock");
  }

  async start(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    try {
      this.lock = await open(this.lockPath, "wx");
    } catch {
      throw new Error(
        `${this.lockPath} exists: another sweeper may be running. Remove it only after confirming none is.`,
      );
    }
    try {
      const data = object(JSON.parse(await readFile(this.path, "utf8")));
      if (data.version !== 1)
        throw new Error("Unsupported sweep state version");
      this.state = {
        version: 1,
        sweeps: object(data.sweeps) as Record<string, Sweep>,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        await this.close();
        throw error;
      }
    }
  }

  async save(): Promise<void> {
    const temporary = `${this.path}.tmp`;
    const file = await open(temporary, "w");
    try {
      await file.writeFile(JSON.stringify(this.state, null, 2));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, this.path);
  }

  async close(): Promise<void> {
    await this.lock?.close();
    this.lock = undefined;
    await unlink(this.lockPath).catch(() => undefined);
  }
}
