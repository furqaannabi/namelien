import Link from "next/link";
import { notFound } from "next/navigation";
import { LockMark } from "../../_components/LockMark";
import { EnsName, HederaId } from "~~/components/namelien/Marks";
import {
  HUMAN_APPROVAL_ABOVE_TINYBAR,
  type Loan,
  applicationSource,
  decisionReasons,
  formatHbar,
  hashscanTransaction,
  label,
  limitBreakdown,
  loanTimeline,
  lockTransactionUrl,
  shortHash,
  statusLabel,
} from "~~/services/namelien/dashboard";
import { getLoans } from "~~/services/namelien/dashboardData";

export const dynamic = "force-dynamic";

const row = "flex justify-between gap-4 py-3 border-t border-nl-rule";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Why a loan was decided the way it was: the evidence, the limit, each agent's words and its HCS trail. */
export default async function LoanPage({ params }: { params: Promise<{ id: string }> }) {
  const id = decodeURIComponent((await params).id);
  const loans = await getLoans();
  if (!loans.ok)
    return (
      <section className="pt-12">
        <BackLink />
        <p className="mt-6 text-[15px] text-nl-muted">Loans unavailable: {loans.error}.</p>
      </section>
    );
  const loan = loans.value.loans.find(candidate => candidate.id === id);
  if (!loan) notFound();

  const events = loans.value.events;
  const reasons = decisionReasons(loan, events);
  const declined = loan.status === "denied";
  const context = loan.context;
  const limit = context ? limitBreakdown(context) : undefined;
  const lockUrl = context ? lockTransactionUrl(context.borrower.lockReference) : undefined;
  const timeline = loanTimeline(events, loan.id);
  const name = loan.request.borrowerName;

  return (
    <>
      <section className="pt-12 pb-10">
        <BackLink />
        <h1 className="mt-5 mb-0 text-[36px] sm:text-[48px] leading-tight font-medium tracking-[-0.025em]">
          {declined ? (
            <>
              Declined: {formatHbar(loan.request.amountTinybar)} HBAR for <EnsName name={name} />
            </>
          ) : (
            <>
              {formatHbar(loan.amountTinybar)} HBAR to <EnsName name={name} />
            </>
          )}
        </h1>
        <p className="mt-4 mb-0 text-[15px] text-nl-muted">
          {statusLabel(loan.status)} · decided {when(loan.createdAt)} · <span className="font-mono">{loan.id}</span>
        </p>
        <p className="mt-2 mb-0 text-[15px] text-nl-muted">{applicationSource(loan)}</p>
      </section>

      <section
        aria-label="Amounts"
        className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] border-t border-nl-ink border-b border-b-nl-rule"
      >
        <Figure title="Asked for" value={formatHbar(loan.request.amountTinybar)} />
        <Figure title="Lent" value={formatHbar(loan.amountTinybar)} divided />
        <Figure title="Limit at the time" value={formatHbar(loan.creditLimitTinybar)} divided />
        <Figure title="Fee" value={formatHbar(loan.feeTinybar)} divided />
      </section>

      <section aria-labelledby="why-h" className="pt-12">
        <h2 id="why-h" className="text-[15px] font-medium mb-4">
          Why
        </h2>
        <ol className="list-none m-0 p-0 border-b border-nl-rule">
          <Step
            who="Hard rules"
            verdict={reasons.policy.length ? "Failed" : "All passed"}
            tone={reasons.policy.length ? "bad" : "good"}
          >
            {reasons.policy.length ? (
              <ul className="m-0 p-0 list-none">
                {reasons.policy.map(reason => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : (
              "Name locked, evidence fresh, verified customer income, amount inside the limit."
            )}
          </Step>
          <Step
            who="Underwriter agent"
            verdict={underwriterVerdict(loan, reasons)}
            tone={underwriterTone(loan, reasons)}
          >
            {reasons.underwriter ?? "A hard rule failed first, so it was not asked."}
          </Step>
          <Step who="Risk agent" verdict={riskVerdict(loan, reasons)} tone={riskTone(loan, reasons)}>
            {reasons.risk ?? "It only reviews loans the underwriter wants to make."}
          </Step>
          {BigInt(loan.amountTinybar) > HUMAN_APPROVAL_ABOVE_TINYBAR && (
            <Step
              who="A person"
              verdict={
                loan.humanApprovedAt ? "Approved" : loan.status === "needs_approval" ? "Waiting" : "Did not approve"
              }
              tone={loan.humanApprovedAt ? "good" : loan.status === "needs_approval" ? "quiet" : "bad"}
            >
              {loan.humanApprovedAt
                ? `Approved ${when(loan.humanApprovedAt)}. Loans over ${formatHbar(HUMAN_APPROVAL_ABOVE_TINYBAR)} HBAR need a person.`
                : `Loans over ${formatHbar(HUMAN_APPROVAL_ABOVE_TINYBAR)} HBAR need a person to approve them.`}
            </Step>
          )}
        </ol>
        {loan.modelUsage?.modelId && (
          <p className="mt-3 mb-0 font-mono text-[13px] text-nl-muted">Model: {loan.modelUsage.modelId}</p>
        )}
      </section>

      {context && limit && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-14 pt-12">
          <section aria-labelledby="read-h">
            <h2 id="read-h" className="text-[15px] font-medium mb-4">
              What it read
            </h2>
            <dl className="m-0 text-[15px] border-b border-nl-rule">
              <div className={row}>
                <dt className="text-nl-muted">Income, last 7 days</dt>
                <dd className="m-0 text-right">
                  {formatHbar(context.revenue.totalTinybar)} HBAR
                  <span className="text-nl-muted">
                    {" "}
                    from {context.revenue.transactionIds.length} payment
                    {context.revenue.transactionIds.length === 1 ? "" : "s"}
                  </span>
                </dd>
              </div>
              {context.revenue.transactionIds.slice(0, 5).map(transactionId => (
                <div key={transactionId} className={`${row} pl-4 text-[13px]`}>
                  <dt className="text-nl-muted">Payment</dt>
                  <dd className="m-0">
                    <a
                      href={hashscanTransaction(transactionId)}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:underline"
                    >
                      <HederaId>{transactionId} ↗</HederaId>
                    </a>
                  </dd>
                </div>
              ))}
              <div className={row}>
                <dt className="text-nl-muted">Payment route</dt>
                <dd className="m-0">
                  <LockMark locked={context.borrower.paymentLocked} />
                  {context.borrower.paymentLocked ? "Locked to Namelien" : "Not locked"}
                </dd>
              </div>
              <div className={row}>
                <dt className="text-nl-muted">Customers paid</dt>
                <dd className="m-0">
                  <HederaId>{context.borrower.repaymentAccountId}</HederaId>
                </dd>
              </div>
              <div className={row}>
                <dt className="text-nl-muted">Lock transaction</dt>
                <dd className="font-mono m-0">
                  {lockUrl ? (
                    <a href={lockUrl} target="_blank" rel="noreferrer" className="text-nl-accent hover:underline">
                      {shortHash(context.borrower.lockReference.slice("sepolia:".length))} ↗
                    </a>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              <div className={row}>
                <dt className="text-nl-muted">{label(name)} already owed</dt>
                <dd className="m-0">{formatHbar(context.borrowerDebtTinybar)} HBAR</dd>
              </div>
              <div className={row}>
                <dt className="text-nl-muted">Pool cash · lent out</dt>
                <dd className="m-0">
                  {formatHbar(context.poolBalanceTinybar)} · {formatHbar(context.poolDebtTinybar)} HBAR
                </dd>
              </div>
              <div className={row}>
                <dt className="text-nl-muted">Read at</dt>
                <dd className="m-0">{when(context.revenue.observedAt)}</dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="limit-h">
            <h2 id="limit-h" className="text-[15px] font-medium mb-4">
              How the limit was set
            </h2>
            <ul className="list-none m-0 p-0 text-[15px] border-b border-nl-rule">
              {limit.caps.map(cap => {
                const binding = cap.key === limit.binding;
                return (
                  <li key={cap.key} className={row}>
                    <span className={binding ? "" : "text-nl-muted"}>
                      {binding && <LockMark locked />}
                      {cap.label}
                    </span>
                    <span className={`whitespace-nowrap ${binding ? "font-medium" : "text-nl-muted"}`}>
                      {formatHbar(cap.tinybar > 0n ? cap.tinybar : 0n)} HBAR
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 mb-0 text-[15px]">
              The lowest one sets the limit: <span className="font-medium">{formatHbar(limit.limit)} HBAR</span>.
            </p>
          </section>
        </div>
      )}

      <section aria-labelledby="hcs-h" className="pt-12">
        <h2 id="hcs-h" className="text-[15px] font-medium mb-1">
          On HCS
        </h2>
        <p className="mt-0 mb-4 text-[15px] text-nl-muted">
          Every step is a message on Hedera&apos;s consensus service.
        </p>
        <ol className="list-none m-0 p-0 text-[15px] border-b border-nl-rule">
          {timeline.map(event => (
            <li
              key={event.id}
              className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-1 py-3 border-t border-nl-rule"
            >
              <span>{event.label}</span>
              <span className="text-nl-muted">{when(event.createdAt)}</span>
              <span className="text-nl-muted">
                {event.details.transactionId ? (
                  <a
                    href={hashscanTransaction(event.details.transactionId)}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {event.details.amountTinybar ? `${formatHbar(event.details.amountTinybar)} HBAR ` : "Transfer "}↗
                  </a>
                ) : (
                  event.details.amountTinybar && `${formatHbar(event.details.amountTinybar)} HBAR`
                )}
              </span>
              <span className="font-mono text-[13px] sm:text-right">
                {event.hcs ? (
                  <a
                    href={hashscanTransaction(event.hcs.transactionId)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-nl-muted hover:underline"
                  >
                    <HederaId>HCS #{event.hcs.sequenceNumber} ↗</HederaId>
                  </a>
                ) : (
                  <span className="text-nl-muted">Not on HCS yet</span>
                )}
              </span>
            </li>
          ))}
          {timeline.length === 0 && <li className={`${row} text-nl-muted`}>No events yet.</li>}
        </ol>
        <p className="mt-3 mb-0 font-mono text-[13px] text-nl-muted">Decision hash {shortHash(loan.decisionHash)}</p>
      </section>
    </>
  );
}

function underwriterDeclined(loan: Loan, reasons: ReturnType<typeof decisionReasons>): boolean {
  return !!reasons.underwriter && loan.status === "denied" && !reasons.risk && !reasons.policy.length;
}

function underwriterVerdict(loan: Loan, reasons: ReturnType<typeof decisionReasons>): string {
  if (!reasons.underwriter) return "Didn't run";
  if (underwriterDeclined(loan, reasons)) return "Declined";
  if (loan.status === "denied" && !reasons.risk) return "Proposed an amount outside the limits";
  return "Wanted to lend";
}

function riskVerdict(loan: Loan, reasons: ReturnType<typeof decisionReasons>): string {
  if (!reasons.risk) return "Not asked";
  return loan.status === "denied" && !reasons.policy.length ? "Blocked it" : "Agreed";
}

function BackLink() {
  return (
    <Link href="/dashboard/loans" className="text-sm text-nl-muted hover:text-nl-ink">
      ← Loans
    </Link>
  );
}

type Tone = "good" | "bad" | "quiet";
const TONE: Record<Tone, string> = { good: "text-nl-accent", bad: "text-nl-danger", quiet: "text-nl-muted" };

function underwriterTone(loan: Loan, reasons: ReturnType<typeof decisionReasons>): Tone {
  if (!reasons.underwriter) return "quiet";
  return underwriterVerdict(loan, reasons) === "Wanted to lend" ? "good" : "bad";
}

function riskTone(loan: Loan, reasons: ReturnType<typeof decisionReasons>): Tone {
  if (!reasons.risk) return "quiet";
  return riskVerdict(loan, reasons) === "Blocked it" ? "bad" : "good";
}

function Step({
  who,
  verdict,
  tone,
  children,
}: {
  who: string;
  verdict: string;
  tone: Tone;
  children: React.ReactNode;
}) {
  return (
    <li className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-x-8 gap-y-1 py-4 border-t border-nl-rule text-[15px]">
      <div>
        <div className="font-medium">{who}</div>
        <div className={TONE[tone]}>{verdict}</div>
      </div>
      <div className="leading-relaxed text-nl-body max-w-[720px]">{children}</div>
    </li>
  );
}

function Figure({ title, value, divided }: { title: string; value: string; divided?: boolean }) {
  return (
    <div className={`py-6 ${divided ? "sm:px-6 sm:border-l border-nl-rule" : "pr-6"}`}>
      <div className="text-sm text-nl-muted">{title}</div>
      <div className="mt-2 text-[26px] font-medium tracking-[-0.01em] whitespace-nowrap">
        {value} <span className="text-base text-nl-muted">HBAR</span>
      </div>
    </div>
  );
}
