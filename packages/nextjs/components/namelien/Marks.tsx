import Image from "next/image";
import Link from "next/link";

/** The Namelien logo for page headers: the n. icon and the name, linking home. */
export function NamelienLogo() {
  return (
    <Link href="/" className="inline-flex items-center gap-2.5 font-mono font-medium text-[15px]">
      <Image
        src="/namelien-icon.svg"
        alt=""
        aria-hidden="true"
        width={26}
        height={26}
        priority
        className="dark:outline dark:outline-1 dark:outline-nl-rule-strong"
      />
      namelien.eth
    </Link>
  );
}

/** An ENS name with the small ENS mark before it; sized to the surrounding text. */
export function EnsName({ name }: { name: string }) {
  return (
    <span className="inline-flex gap-[0.35em]">
      <Image
        src="/ENS-Mark-Blue.svg"
        alt=""
        aria-hidden="true"
        width={202}
        height={231}
        className="h-[0.78em] w-auto self-start mt-[0.17em] shrink-0"
      />
      <span className="[overflow-wrap:anywhere]">{name}</span>
    </span>
  );
}

/** A Hedera account or transaction id with the small Hedera icon before it. */
export function HederaId({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-baseline gap-[0.4em] font-mono">
      <Image
        src="/Hedera-Icon-Dark.svg"
        alt=""
        aria-hidden="true"
        width={1200}
        height={1200}
        className="h-[1.05em] w-auto self-center shrink-0 dark:hidden"
      />
      <Image
        src="/Hedera-Icon-White.svg"
        alt=""
        aria-hidden="true"
        width={1200}
        height={1200}
        className="h-[1.05em] w-auto self-center shrink-0 hidden dark:block"
      />
      {children}
    </span>
  );
}
