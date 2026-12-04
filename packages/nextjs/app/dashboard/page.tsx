import Link from "next/link";
import { LockMark } from "./_components/LockMark";
import { EnsName } from "~~/components/namelien/Marks";
import {
  POOL_LIMIT_TINYBAR,
  creditLimitTinybar,
  earnedTinybar,
  formatHbar,
  owedTinybar,
} from "~~/services/namelien/dashboard";
import { dashboardNames, getBorrower, getLoans } from "~~/services/namelien/dashboardData";

export const dynamic = "force-dynamic";

export default async function NamesPage() {
  const loans = await getLoans();
  const loanList = loans.ok ? loans.value.loans : [];
  const names = dashboardNames(loanList);
  const rows = await Promise.all(names.map(async name => ({ name, borrower: await getBorrower(name) })));
  const earned = rows.reduce(
    (sum, row) => sum + (row.borrower.ok && row.borrower.value ? earnedTinybar(row.borrower.value) : 0n),
    0n,
  );

  return (
    <>
      <section className="pt-18 pb-10">
        <h1 className="text-[44px] font-medium tracking-[-0.02em] m-0">Names</h1>
        <p className="mt-3 text-[17px] leading-normal text-[#6B6B6B] max-w-[560px]">
          While a loan is open, a borrower&apos;s name sends its customers&apos; payments to Namelien.
        </p>
      </section>

      <ul className="border-t border-[#0E0E0E] list-none m-0 p-0">
        {rows.map(({ name, borrower }) => (
          <li key={name}>
            <Link
              href={`/dashboard/names/${name}`}
              className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto] gap-x-8 gap-y-3 items-baseline py-7 border-b border-[#E6E6E6] hover:bg-[#FAFAFA] group"
            >
              <span className="text-[26px] font-medium tracking-[-0.01em]">
                <EnsName name={name} />
              </span>
              {borrower.ok && borrower.value ? (
                <>
                  <span className="text-[15px]">
                    <LockMark locked={borrower.value.paymentLocked} />
                    {borrower.value.paymentLocked ? "Locked to Namelien" : "Not locked"}
                  </span>
                  <span className="text-[15px] text-[#6B6B6B]">
                    Owes{" "}
                    <span className="text-[#0E0E0E]">{loans.ok ? formatHbar(owedTinybar(loanList, name)) : "—"}</span> ·
                    income-based limit {formatHbar(creditLimitTinybar(borrower.value, loanList))} HBAR
                  </span>
                </>
              ) : (
                <span className="text-[15px] text-[#6B6B6B] col-span-2">
                  {borrower.ok ? "Not issued under namelien.eth" : `Can't read this name: ${borrower.error}`}
                </span>
              )}
              <span className="text-[15px] text-[#6B6B6B] sm:text-right group-hover:text-[#0E0E0E]">Open →</span>
            </Link>
          </li>
        ))}
      </ul>

      {names.length === 0 && (
        <p className="py-7 text-[15px] text-[#6B6B6B]">
          No borrower names yet. Issue one with <span className="font-mono">npm --prefix ens run issue</span>, then add
          it to <span className="font-mono">NAMELIEN_DASHBOARD_NAMES</span>.
        </p>
      )}

      <p className="font-mono mt-10 text-[13px] text-[#6B6B6B]">
        {loans.ok
          ? `${formatHbar(owedTinybar(loanList))} HBAR lent of the ${formatHbar(POOL_LIMIT_TINYBAR)} HBAR pool limit`
          : `Loans unavailable: ${loans.error}`}
        {" · "}
        {formatHbar(earned)} HBAR earned by borrowers this week
      </p>
    </>
  );
}
