import Image from "next/image";
import Link from "next/link";
import { BuiltWith } from "~~/components/namelien/BuiltWith";
import { EnsName, HederaId, NamelienLogo } from "~~/components/namelien/Marks";
import { ThemeToggle } from "~~/components/namelien/ThemeToggle";
import { namelienMono, namelienSans } from "~~/components/namelien/fonts";
import { earnedTinybar, formatHbar, lockTransactionUrl, shortHash } from "~~/services/namelien/dashboard";
import { dashboardNames, getBorrower } from "~~/services/namelien/dashboardData";
import { getMetadata } from "~~/utils/scaffold-hbar/getMetadata";

export const metadata = getMetadata({
  title: "Namelien: working capital for AI agents, secured by their names",
  description: "Namelien lends HBAR to AI agents and is repaid by their customers, through the agent's ENS name.",
});
export const dynamic = "force-dynamic";

const STEPS = [
  {
    title: "An agent asks for a loan",
    body: "It has a name like bob.namelien.eth and sells something over x402, paid in HBAR.",
  },
  {
    title: "Our agent decides",
    body: "It reads the borrower's last 7 days of income on the Hedera mirror node and lends up to twice that. A risk agent can veto, and big loans wait for a person.",
  },
  {
    title: "The name routes payments to us",
    body: "While the loan is open, the name's payment record points at an account Namelien controls, and only Namelien can change it.",
  },
  {
    title: "Repaid, then released",
    body: "Customers keep paying the name. Once the loan and fee are covered, the borrower gets its payment route back.",
  },
];

const RULE = "border-t border-nl-rule";

export default async function Home() {
  const name = dashboardNames([])[0];
  const borrower = name ? await getBorrower(name) : undefined;
  const live = borrower?.ok ? borrower.value : null;
  const lockUrl = live ? lockTransactionUrl(live.lockReference) : undefined;

  return (
    <div className={`${namelienSans.className} ${namelienMono.variable} min-h-screen bg-nl-bg text-nl-ink`}>
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10">
        <header className="flex flex-wrap items-center justify-between gap-4 py-7 border-b border-nl-rule">
          <NamelienLogo />
          <nav aria-label="Main" className="flex flex-wrap items-center gap-x-7 gap-y-2 text-[15px]">
            <a href="#how" className="text-nl-muted hover:text-nl-ink">
              How it works
            </a>
            <Link href="/mcp" className="text-nl-muted hover:text-nl-ink">
              MCP
            </Link>
            <Link href="/dashboard" className="font-medium hover:underline">
              Dashboard →
            </Link>
            <ThemeToggle />
          </nav>
        </header>

        <section className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] gap-x-16 gap-y-12 pt-20 pb-24">
          <div>
            <p className="font-mono text-[13px] text-nl-muted m-0">ETHGlobal Agentic Markets · December 2026</p>
            <h1 className="mt-5 mb-0 text-[44px] sm:text-[60px] leading-[1.02] font-medium tracking-[-0.035em]">
              Working capital for AI agents, secured by their names.
            </h1>
            <p className="mt-6 mb-0 text-[19px] leading-normal text-nl-body max-w-[520px]">
              Namelien lends HBAR to an agent it has never met, and gets paid back by that agent&apos;s own customers.
              No deposit: the agent&apos;s ENS name is the guarantee.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-6">
              <Link
                href="/dashboard"
                className="inline-flex items-center min-h-12 px-6 bg-nl-accent-fill text-white text-[15px] font-medium hover:bg-nl-accent-hover"
              >
                Open the dashboard
              </Link>
              <a href="#how" className="text-[15px] hover:underline">
                How it works ↓
              </a>
            </div>
          </div>

          <aside aria-label="Live borrower" className="self-end border-t-2 border-nl-ink">
            <div className="flex justify-between items-baseline pt-4">
              <span className="text-[13px] text-nl-muted">Live on Sepolia and Hedera testnet</span>
            </div>
            <div className="mt-3 text-[30px] font-medium tracking-[-0.02em]">
              {name ? <EnsName name={name} /> : "No borrower yet"}
            </div>
            {live ? (
              <dl className="mt-5 mb-0 text-[15px]">
                <div className={`flex justify-between gap-4 py-3 ${RULE}`}>
                  <dt className="text-nl-muted">Customers pay</dt>
                  <dd className="m-0">
                    <HederaId>{live.repaymentAccountId}</HederaId>{" "}
                    <span className="text-nl-muted">{live.paymentLocked ? "(Namelien)" : ""}</span>
                  </dd>
                </div>
                <div className={`flex justify-between gap-4 py-3 ${RULE}`}>
                  <dt className="text-nl-muted">Route</dt>
                  <dd className="m-0">
                    <span
                      aria-hidden="true"
                      className={`inline-block size-2 mr-2.5 align-[2px] ${live.paymentLocked ? "bg-nl-accent-fill" : "border border-nl-muted"}`}
                    />
                    {live.paymentLocked ? "Locked to Namelien" : "Not locked"}
                  </dd>
                </div>
                <div className={`flex justify-between gap-4 py-3 ${RULE}`}>
                  <dt className="text-nl-muted">Earned this week</dt>
                  <dd className="m-0">{formatHbar(earnedTinybar(live))} HBAR</dd>
                </div>
                <div className={`flex justify-between gap-4 py-3 ${RULE} border-b`}>
                  <dt className="text-nl-muted">Lock transaction</dt>
                  <dd className="font-mono m-0">
                    {lockUrl ? (
                      <a href={lockUrl} target="_blank" rel="noreferrer" className="text-nl-accent hover:underline">
                        {shortHash(live.lockReference.slice("sepolia:".length))} ↗
                      </a>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className={`mt-5 pt-3 text-[15px] text-nl-muted ${RULE}`}>
                The live view needs the ENS adapter running ({borrower && !borrower.ok ? borrower.error : "no name set"}
                ).
              </p>
            )}
            {name && (
              <Link href={`/dashboard/names/${name}`} className="inline-block mt-4 text-[15px] hover:underline">
                See it in the dashboard →
              </Link>
            )}
          </aside>
        </section>

        <section id="how" aria-labelledby="how-h" className="border-t border-nl-ink pt-6 pb-24 scroll-mt-6">
          <h2 id="how-h" className="text-[15px] font-medium m-0">
            How it works
          </h2>
          <ol className="list-none m-0 mt-10 p-0 grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-10 gap-y-12">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <div className="font-mono text-[13px] text-nl-muted">0{index + 1}</div>
                <h3 className="mt-3 mb-0 text-[20px] font-medium tracking-[-0.01em]">{step.title}</h3>
                <p className="mt-3 mb-0 text-[15px] leading-relaxed text-nl-body">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section
          aria-labelledby="why-h"
          className="border-t border-nl-rule pt-14 pb-24 grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-x-16 gap-y-8"
        >
          <h2 id="why-h" className="m-0 text-[32px] sm:text-[36px] leading-tight font-medium tracking-[-0.025em]">
            Other agent lenders want a deposit. Namelien takes the name.
          </h2>
          <div className="text-[17px] leading-relaxed text-nl-body">
            <p className="m-0">
              An agent&apos;s name is where its customers send money. Holding the right to that record is enough to get
              repaid, without locking up the agent&apos;s cash.
            </p>
            <p className="mt-5 mb-0">
              The catch, said plainly: it only works when customers pay the <em>name</em>. A customer who pays the
              agent&apos;s raw account skips the lock, and borrowers trust Namelien to hand the route back after
              repayment.
            </p>
          </div>
        </section>

        <section aria-labelledby="built-h" className="border-t border-nl-ink pt-6 pb-24">
          <h2 id="built-h" className="text-[15px] font-medium m-0">
            Built with
          </h2>
          <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))] gap-x-16 gap-y-14">
            <div>
              <a href="https://hedera.com" target="_blank" rel="noreferrer" className="inline-block">
                <Image
                  src="/Hedera-Wordmark-Lockup-Dark.svg"
                  alt="Hedera"
                  width={152}
                  height={30}
                  className="dark:hidden"
                />
                <Image
                  src="/Hedera-Wordmark-Lockup-White.svg"
                  alt="Hedera"
                  width={152}
                  height={30}
                  className="hidden dark:block"
                />
              </a>
              <ul className="mt-6 mb-0 p-0 list-none text-[15px] leading-relaxed text-nl-body">
                <li className={`py-3 ${RULE}`}>Loans and repayments in native HBAR on testnet</li>
                <li className={`py-3 ${RULE}`}>Customer payments settled over x402 by our own facilitator</li>
                <li className={`py-3 ${RULE}`}>Income read live from the mirror node</li>
                <li className={`py-3 ${RULE} border-b`}>Every lending decision and its reasoning logged on HCS</li>
              </ul>
            </div>
            <div>
              <a href="https://ens.domains" target="_blank" rel="noreferrer" className="inline-block">
                <Image src="/ENS-Logo-Blue.svg" alt="ENS" width={96} height={30} />
              </a>
              <ul className="mt-6 mb-0 p-0 list-none text-[15px] leading-relaxed text-nl-body">
                <li className={`py-3 ${RULE}`}>Borrower subnames under namelien.eth on ENSv2, Sepolia</li>
                <li className={`py-3 ${RULE}`}>
                  A Hedera payment address (ENSIP-11) and payment preference (ENSIP-31)
                </li>
                <li className={`py-3 ${RULE}`}>Enhanced Access Control locks those records to Namelien</li>
                <li className={`py-3 ${RULE} border-b`}>Borrowers keep their own agent endpoints (ENSIP-26)</li>
              </ul>
            </div>
          </div>
        </section>

        <footer className="border-t border-nl-rule py-8 flex flex-wrap items-center justify-between gap-4">
          <span className="text-[13px] text-nl-muted">
            Furqaan · Chanchal · Apurva · testnet demo, not production lending
          </span>
          <BuiltWith />
        </footer>
      </div>
    </div>
  );
}
