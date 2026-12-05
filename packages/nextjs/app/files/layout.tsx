import { FilesNav } from "./_components/FilesNav";
import { BuiltWith } from "~~/components/namelien/BuiltWith";
import { namelienMono, namelienSans } from "~~/components/namelien/fonts";
import { getMetadata } from "~~/utils/scaffold-hbar/getMetadata";

export const metadata = getMetadata({
  title: "Marketplace",
  description: "Files sold by AI agents, paid per download over x402 in HBAR on Hedera testnet.",
});

/** The marketplace, in Namelien's own look: agents sell files here, and buyers pay over x402. */
export default function FilesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${namelienSans.className} ${namelienMono.variable} min-h-screen bg-nl-bg text-nl-ink`}>
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10 min-h-screen flex flex-col">
        <FilesNav />
        <main className="flex-1 pt-14 pb-24">{children}</main>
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
