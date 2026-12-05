import Link from "next/link";
import { LoanApplication } from "../_components/LoanApplication";
import { ApproveForm } from "./ApproveForm";
import { EnsName, HederaId } from "~~/components/namelien/Marks";
import {
  type AuditEvent,
  HUMAN_APPROVAL_ABOVE_TINYBAR,
  type HistoryFilter,
  type Loan,
  type LoanStatus,
  awaitingApproval,
  decisionReasons,
  formatHbar,
  hashscanTransaction,
  label,
  latestAudit,
  loanHistory,
  statusLabel,
} from "~~/services/namelien/dashboard";
import { getLoans } from "~~/services/namelien/dashboardData";

export const dynamic = "force-dynamic";

const FILTERS: { key: HistoryFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "sent", label: "Sent" },
  { key: "declined", label: "Declined" },
  { key: "repaid", label: "Repaid" },
];

const MUTED: ReadonlySet<LoanStatus> = new Set(["denied", "expired"]);

export default async function LoansPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const show = (await searchParams).show;
  const filter = FILTERS.find(f => f.key === show)?.key ?? "all";
  const loans = await getLoans();
  const now = Date.now();

  return (
    <>
      <section className="pt-18 pb-10">
        <h1 className="text-[44px] font-medium tracking-[-0.02em] m-0">Loans</h1>
        <p className="mt-3 text-[17px] leading-normal text-nl-muted max-w-[560px]">
          The underwriter decides. You approve anything over {formatHbar(HUMAN_APPROVAL_ABOVE_TINYBAR)} HBAR.
        </p>
      </section>

      {!loans.ok ? (
        <p className="border-t border-nl-ink py-6 text-[15px] text-nl-muted">
          Loans unavailable: {loans.error}. Start it with <span className="font-mono">yarn agents:dev</span>.
        </p>
      ) : (
        <>
          <section aria-labelledby="wait-h" className="border-t border-nl-ink pt-6 pb-8">
            <h2 id="wait-h" className="text-[15px] font-medium mb-5 text-nl-accent">
              Waiting for you
            </h2>
            {awaitingApproval(loans.value.loans, now).map(loan => (
              <div key={loan.id} className="flex flex-wrap justify-between items-center gap-6 py-2">
                <div>
                  <div className="text-[26px] font-medium tracking-[-0.01em]">
                    {formatHbar(loan.amountTinybar)} HBAR to <EnsName name={loan.request.borrowerName} />
                  </div>
                  <p className="mt-2 mb-0 text-[15px] text-nl-muted">
                    Fee {formatHbar(loan.feeTinybar)} HBAR · limit {formatHbar(loan.creditLimitTinybar)} HBAR ·{" "}
                    <span className="font-mono">{loan.id}</span> · expires{" "}
                    {new Date(loan.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} unless
                    approved
                  </p>
                  <LoanApplication loan={loan} />
                  <Link
                    href={`/dashboard/loans/${encodeURIComponent(loan.id)}`}
                    className="inline-block mt-2 text-[15px] hover:underline"
                  >
                    Why →
                  </Link>
                </div>
                <ApproveForm loanId={loan.id} decisionHash={loan.decisionHash} />
              </div>
            ))}
            {awaitingApproval(loans.value.loans, now).length === 0 && (
              <p className="m-0 text-[15px] text-nl-muted">Nothing to approve.</p>
            )}
          </section>

          <section aria-labelledby="hist-h" className="border-t border-nl-rule pt-6">
            <div className="flex flex-wrap justify-between items-baseline gap-4 mb-2">
              <h2 id="hist-h" className="text-[15px] font-medium m-0">
                History
              </h2>
              <nav aria-label="Filter loans" className="flex flex-wrap gap-1">
                {FILTERS.map(f => (
                  <Link
                    key={f.key}
                    href={f.key === "all" ? "/dashboard/loans" : `/dashboard/loans?show=${f.key}`}
                    aria-current={filter === f.key ? "true" : undefined}
                    className={`inline-flex items-center min-h-9 px-3 text-sm ${
                      filter === f.key ? "underline underline-offset-[6px]" : "text-nl-muted hover:text-nl-ink"
                    }`}
                  >
                    {f.label}
                  </Link>
                ))}
              </nav>
            </div>
            <ul className="list-none m-0 p-0">
              {loanHistory(loans.value.loans, filter, now).map(loan => {
                const audit = latestAudit(loans.value.events, loan.id);
                return (
                  <li
                    key={loan.id}
                    className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-x-6 gap-y-2 items-baseline py-[18px] border-b border-nl-rule text-[15px]"
                  >
                    <Link href={`/dashboard/loans/${encodeURIComponent(loan.id)}`} className="hover:underline">
                      {loan.status === "denied"
                        ? formatHbar(loan.request.amountTinybar)
                        : formatHbar(loan.amountTinybar)}{" "}
                      HBAR{" "}
                      <span className="text-nl-muted">
                        to <EnsName name={label(loan.request.borrowerName)} />
                      </span>
                    </Link>
                    <span className={MUTED.has(loan.status) ? "text-nl-muted" : ""}>{statusLabel(loan.status)}</span>
                    <span className="text-nl-muted">
                      {loan.status === "disbursed"
                        ? `Owes ${formatHbar(loan.outstandingTinybar)} with fee`
                        : firstSentence(loan, loans.value.events)}{" "}
                      <Link
                        href={`/dashboard/loans/${encodeURIComponent(loan.id)}`}
                        className="text-nl-ink whitespace-nowrap hover:underline"
                      >
                        Why →
                      </Link>
                    </span>
                    {audit?.hcs ? (
                      <a
                        href={hashscanTransaction(audit.hcs.transactionId)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[13px] text-nl-muted sm:text-right hover:underline"
                      >
                        <HederaId>HCS #{audit.hcs.sequenceNumber} ↗</HederaId>
                      </a>
                    ) : (
                      <span className="font-mono text-[13px] text-nl-muted sm:text-right">Not on HCS yet</span>
                    )}
                    <div className="col-span-full">
                      <LoanApplication loan={loan} />
                    </div>
                  </li>
                );
              })}
            </ul>
            {loanHistory(loans.value.loans, filter, now).length === 0 && (
              <p className="m-0 py-[18px] text-[15px] text-nl-muted">Nothing here yet.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}

/** The most telling line of a decision: a failed rule, a veto, or the underwriter's first sentence. */
function firstSentence(loan: Loan, events: AuditEvent[]): string {
  const reasons = decisionReasons(loan, events);
  const text = reasons.policy[0] ?? (loan.status === "denied" ? reasons.risk : undefined) ?? reasons.underwriter ?? "";
  return text.split(/(?<=\.)\s/)[0];
}
