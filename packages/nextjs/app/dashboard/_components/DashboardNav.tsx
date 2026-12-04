"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { NamelienLogo } from "~~/components/namelien/Marks";

const REFRESH_MS = 15_000;

export function DashboardNav({ toApprove, renderedAt }: { toApprove: number; renderedAt: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [now, setNow] = useState(() => Date.parse(renderedAt));

  // Live: re-read ENS, the mirror node and the loan book every 15 seconds.
  useEffect(() => {
    const refresh = setInterval(() => router.refresh(), REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(refresh);
      clearInterval(tick);
    };
  }, [router]);

  const age = Math.max(0, Math.round((now - Date.parse(renderedAt)) / 1000));
  const onLoans = pathname.startsWith("/dashboard/loans");
  const active = "font-medium border-b-2 border-[#0E0E0E] pb-1";
  const idle = "text-[#6B6B6B] pb-1 hover:text-[#0E0E0E]";

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 py-7 border-b border-[#E6E6E6]">
      <nav aria-label="Dashboard" className="flex flex-wrap items-center gap-8 text-[15px]">
        <NamelienLogo />
        <Link href="/dashboard" aria-current={onLoans ? undefined : "page"} className={onLoans ? idle : active}>
          Names
        </Link>
        <Link href="/dashboard/loans" aria-current={onLoans ? "page" : undefined} className={onLoans ? active : idle}>
          Loans
          {toApprove > 0 && <span className="text-[#2F49F5]"> · {toApprove} to approve</span>}
        </Link>
      </nav>
      <span className="font-mono text-xs text-[#6B6B6B]" aria-live="off">
        Sepolia · Hedera testnet · updated {age} s ago
      </span>
    </header>
  );
}
