import { Geist, Geist_Mono } from "next/font/google";
import { DashboardNav } from "./_components/DashboardNav";
import { awaitingApproval } from "~~/services/namelien/dashboard";
import { getLoans } from "~~/services/namelien/dashboardData";
import { getMetadata } from "~~/utils/scaffold-hbar/getMetadata";

const sans = Geist({ subsets: ["latin"] });
// Tailwind's `font-mono` reads --font-mono, so mono text inside uses Geist Mono.
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata = getMetadata({
  title: "Namelien dashboard",
  description: "Borrower names, locks and loans for namelien.eth",
});
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const loans = await getLoans();
  const toApprove = loans.ok ? awaitingApproval(loans.value.loans, Date.now()).length : 0;

  return (
    <div className={`${sans.className} ${mono.variable} min-h-screen bg-white text-[#0E0E0E]`}>
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10 pb-20">
        <DashboardNav toApprove={toApprove} renderedAt={new Date().toISOString()} />
        {children}
      </div>
    </div>
  );
}
