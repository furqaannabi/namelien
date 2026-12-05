import Link from "next/link";
import { type Loan, applicationSource, formatHbar } from "~~/services/namelien/dashboard";

export function LoanApplication({ loan }: { loan: Loan }) {
  return (
    <div className="mt-3 text-[15px] max-w-[720px]">
      <p className="m-0 text-nl-muted">
        Application for{" "}
        <Link href={`/dashboard/names/${encodeURIComponent(loan.request.borrowerName)}`} className="underline">
          {loan.request.borrowerName}
        </Link>{" "}
        · requested {formatHbar(loan.request.amountTinybar)} HBAR
      </p>
      <p className="mt-1 mb-0 text-[13px] text-nl-muted">
        {applicationSource(loan)} · request <span className="font-mono break-all">{loan.request.requestId}</span>
      </p>
      <p className="mt-3 mb-1 font-medium">Decision reasoning</p>
      <p className="m-0 whitespace-pre-line break-words">{loan.reasoning || "No reasoning recorded."}</p>
    </div>
  );
}
