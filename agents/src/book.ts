import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { LanguageModelUsage } from "ai";
import {
  amount,
  object,
  parseRequest,
  ServiceError,
  type CreditContext,
  type LoanRequest,
} from "./domain.ts";

export type LoanStatus =
  | "denied"
  | "needs_approval"
  | "approved"
  | "disbursing"
  | "disbursed"
  | "execution_unknown"
  | "repaid"
  | "expired";
export type Loan = {
  id: string;
  request: LoanRequest;
  status: LoanStatus;
  createdAt: string;
  expiresAt: string;
  amountTinybar: string;
  feeTinybar: string;
  outstandingTinybar: string;
  creditLimitTinybar: string;
  reasoning: string;
  decisionHash: string;
  context: CreditContext;
  humanApprovedAt?: string;
  transactionId?: string;
  disbursementStartedAt?: string;
  modelUsage?: {
    modelId?: string;
    underwriter: LanguageModelUsage;
    reviewer?: LanguageModelUsage;
  };
  // Present when the borrower applied through POST /apply (src/apply.ts).
  application?: { expiresAt: string; signature: string };
};
export type AuditReference = { transactionId: string; sequenceNumber: string };
export type AuditEvent = {
  id: string;
  loanId: string;
  type: string;
  createdAt: string;
  details: Record<string, string>;
  hcs?: AuditReference;
};
export type BookState = {
  version: 1;
  loans: Record<string, Loan>;
  events: AuditEvent[];
  repayments: Record<string, string>;
};

export class LoanBook {
  // shortcut: one local writer owns this book; use transactional storage before running multiple writers.
  state: BookState = { version: 1, loans: {}, events: [], repayments: {} };
  path: string;
  private lockPath: string;
  private lock: Awaited<ReturnType<typeof open>> | undefined;
  constructor(path: string) {
    this.path = path;
    this.lockPath = join(dirname(path), "writer.lock");
  }

  async start(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    try {
      this.lock = await open(this.lockPath, "wx", 0o600);
    } catch {
      throw new Error(
        "Loan book is locked. Run one writer; after a crash verify the old process is stopped before removing writer.lock.",
      );
    }
    await this.lock.writeFile(String(process.pid));
    try {
      let raw: string;
      try {
        raw = await readFile(this.path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          await this.save();
          return;
        }
        throw error;
      }
      const state = object(JSON.parse(raw));
      if (state.version !== 1 || !Array.isArray(state.events))
        throw new Error("Invalid loan book");
      const loans = object(state.loans);
      object(state.repayments);
      for (const [id, value] of Object.entries(loans)) {
        const loan = object(value);
        const request = parseRequest(loan.request);
        if (
          id !== request.requestId ||
          ![
            "denied",
            "needs_approval",
            "approved",
            "disbursing",
            "disbursed",
            "execution_unknown",
            "repaid",
            "expired",
          ].includes(String(loan.status))
        )
          throw new Error("Invalid saved loan");
        for (const key of [
          "amountTinybar",
          "feeTinybar",
          "outstandingTinybar",
          "creditLimitTinybar",
        ])
          amount(loan[key]);
        if (
          !Number.isFinite(Date.parse(String(loan.createdAt))) ||
          !Number.isFinite(Date.parse(String(loan.expiresAt)))
        )
          throw new Error("Invalid saved loan time");
        object(loan.context);
      }
      this.state = state as unknown as BookState;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async save(): Promise<void> {
    if (!this.lock) throw new ServiceError(503, "Loan book is not open");
    const temp = `${this.path}.tmp`;
    const file = await open(temp, "w", 0o600);
    try {
      await file.writeFile(JSON.stringify(this.state, null, 2) + "\n");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, this.path);
    const directory = await open(dirname(this.path), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }

  async close(): Promise<void> {
    if (!this.lock) return;
    await this.lock.close();
    this.lock = undefined;
    await unlink(this.lockPath);
  }
}
