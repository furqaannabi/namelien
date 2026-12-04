import Link from "next/link";
import { notFound } from "next/navigation";
import { LockMark } from "../../_components/LockMark";
import { EnsName, HederaId } from "~~/components/namelien/Marks";
import {
  BORROWER_NAME_RE,
  creditLimitTinybar,
  earnedTinybar,
  formatHbar,
  hashscanTransaction,
  label,
  lockTransactionUrl,
  owedTinybar,
  releaseReady,
  shortHash,
} from "~~/services/namelien/dashboard";
import { getBorrower, getLoans } from "~~/services/namelien/dashboardData";

export const dynamic = "force-dynamic";

const row = "flex justify-between gap-4 py-3 border-t border-[#E6E6E6]";

export default async function NamePage({ params }: { params: Promise<{ name: string }> }) {
  const name = decodeURIComponent((await params).name).toLowerCase();
  if (!BORROWER_NAME_RE.test(name)) notFound();
  const [borrower, loans] = await Promise.all([getBorrower(name), getLoans()]);
  if (borrower.ok && !borrower.value) notFound();

  const loanList = loans.ok ? loans.value.loans : [];
  const owed = owedTinybar(loanList, name);
  const b = borrower.ok ? borrower.value : null;
  const lockUrl = b ? lockTransactionUrl(b.lockReference) : undefined;
  const canRelease = b?.paymentLocked && loans.ok && releaseReady(name, loanList, loans.value.events);

  return (
    <>
      <section className="pt-12 pb-10">
        <Link href="/dashboard" className="text-sm text-[#6B6B6B] hover:text-[#0E0E0E]">
          ← Names
        </Link>
        <h1 className="mt-5 mb-0 text-[40px] sm:text-[56px] font-medium tracking-[-0.025em]">
          <EnsName name={name} />
        </h1>
        <p className="mt-4 text-[17px] leading-normal max-w-[620px]">
          {!b ? (
            <span className="text-[#6B6B6B]">
              Can&apos;t read this name right now: {!borrower.ok && borrower.error}.
            </span>
          ) : b.paymentLocked ? (
            <>
              <LockMark locked />
              {!loans.ok
                ? "Locked. Customers paying this name pay Namelien."
                : owed > 0n
                  ? "Locked. Customers paying this name pay Namelien until the loan is repaid."
                  : "Locked. Customers paying this name pay Namelien, and it can borrow."}
            </>
          ) : b.repaymentAccountId === b.accountId ? (
            <>
              <LockMark locked={false} />
              Released. Payments go to {label(name)}&apos;s own account. It is locked again before its next loan.
            </>
          ) : (
            <>
              <LockMark locked={false} />
              Not locked. Payments go to the borrower, so Namelien won&apos;t lend against this name.
            </>
          )}
        </p>
      </section>

      {b && (
        <>
          <section
            aria-label="Loan"
            className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] border-t border-[#0E0E0E] border-b border-b-[#E6E6E6]"
          >
            <Figure title="Owes" value={loans.ok ? formatHbar(owed) : "—"} />
            <Figure title="Income-based limit" value={formatHbar(creditLimitTinybar(b, loanList))} divided />
            <Figure title="Earned this week" value={formatHbar(earnedTinybar(b))} divided />
          </section>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-14 pt-12">
            <section aria-labelledby="route-h">
              <h2 id="route-h" className="text-[15px] font-medium mb-4">
                Payment route
              </h2>
              <dl className="m-0 text-[15px] border-b border-[#E6E6E6]">
                <div className={row}>
                  <dt className="text-[#6B6B6B]">Payments go to</dt>
                  <dd className="m-0">
                    <HederaId>{b.repaymentAccountId}</HederaId>
                  </dd>
                </div>
                <div className={row}>
                  <dt className="text-[#6B6B6B]">{label(name)}&apos;s own account</dt>
                  <dd className="m-0">
                    <HederaId>{b.accountId}</HederaId>
                  </dd>
                </div>
                <div className={row}>
                  <dt className="text-[#6B6B6B]">Locked in</dt>
                  <dd className="font-mono m-0">
                    {lockUrl ? (
                      <a href={lockUrl} target="_blank" rel="noreferrer" className="text-[#2F49F5] hover:underline">
                        {shortHash(b.lockReference.slice("sepolia:".length))} ↗
                      </a>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div className={row}>
                  <dt className="text-[#6B6B6B]">{label(name)} can&apos;t change the route</dt>
                  <dd className="m-0">{b.paymentLocked ? "All checks pass" : "No"}</dd>
                </div>
              </dl>
            </section>

            <section aria-labelledby="receipts-h">
              <h2 id="receipts-h" className="text-[15px] font-medium mb-4">
                Payments received this week
              </h2>
              <ul className="list-none m-0 p-0 text-[15px] border-b border-[#E6E6E6]">
                {b.receipts.map(receipt => (
                  <li key={receipt.transactionId} className={row}>
                    <span>
                      <HederaId>{receipt.payerAccountId}</HederaId> <span className="text-[#6B6B6B]">paid</span>
                    </span>
                    <a
                      href={hashscanTransaction(receipt.transactionId)}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:underline"
                    >
                      {formatHbar(receipt.amountTinybar)} HBAR ↗
                    </a>
                  </li>
                ))}
                {b.receipts.length === 0 && <li className={`${row} text-[#6B6B6B]`}>None in the last 7 days</li>}
              </ul>
            </section>
          </div>

          {b.paymentLocked && (
            <section
              aria-labelledby="release-h"
              className="mt-16 pt-6 border-t border-[#E6E6E6] flex flex-wrap items-center justify-between gap-4"
            >
              <div>
                <h2 id="release-h" className="text-[15px] font-medium m-0">
                  Give {label(name)} the name back
                </h2>
                <p className="mt-1.5 mb-0 text-sm text-[#6B6B6B]">
                  {canRelease
                    ? "Repaid and recorded on HCS. The keeper releases it within a minute; if it isn't running:"
                    : "Happens automatically once the loan is repaid and the repayment is recorded on HCS."}
                </p>
                {canRelease && (
                  <code className="font-mono block mt-3 text-[13px] bg-[#F5F5F5] px-3 py-2 break-all">
                    npm --prefix ens run set-payment-account -- --label {label(name)} --account {b.accountId}
                  </code>
                )}
              </div>
              <span className="font-mono text-[13px] text-[#6B6B6B]">
                {canRelease ? "Releasing" : owed > 0n ? "Waiting for repayment" : "Automatic"}
              </span>
            </section>
          )}
        </>
      )}
    </>
  );
}

function Figure({ title, value, divided }: { title: string; value: string; divided?: boolean }) {
  return (
    <div className={`py-6 ${divided ? "sm:px-6 sm:border-l border-[#E6E6E6]" : "pr-6"}`}>
      <div className="text-sm text-[#6B6B6B]">{title}</div>
      <div className="mt-2 text-[32px] font-medium tracking-[-0.01em]">
        {value} <span className="text-base text-[#6B6B6B]">HBAR</span>
      </div>
    </div>
  );
}
