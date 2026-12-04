import { DashboardNav } from "./_components/DashboardNav";
import { BuiltWith } from "~~/components/namelien/BuiltWith";
import { namelienMono, namelienSans } from "~~/components/namelien/fonts";
import { awaitingApproval } from "~~/services/namelien/dashboard";
import { getLoans } from "~~/services/namelien/dashboardData";
import { getMetadata } from "~~/utils/scaffold-hbar/getMetadata";

export const metadata = getMetadata({
  title: "Dashboard",
  description: "Borrower names, locks and loans for namelien.eth",
});
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const loans = await getLoans();
  const toApprove = loans.ok ? awaitingApproval(loans.value.loans, Date.now()).length : 0;

  return (
    <div className={`${namelienSans.className} ${namelienMono.variable} min-h-screen bg-white text-[#0E0E0E]`}>
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10">
        <DashboardNav toApprove={toApprove} renderedAt={new Date().toISOString()} />
        <div className="pb-20">{children}</div>
        <footer className="border-t border-[#E6E6E6] py-6">
          <BuiltWith />
        </footer>
      </div>
    </div>
  );
}
