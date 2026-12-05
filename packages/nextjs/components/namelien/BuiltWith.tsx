import Image from "next/image";

/** Small sponsor credit: the Hedera and ENS marks, each linking to its site. */
export function BuiltWith({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-nl-muted ${className}`}>
      <span>Built on</span>
      <a
        href="https://hedera.com"
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center opacity-80 hover:opacity-100"
      >
        <Image src="/Hedera-Wordmark-Lockup-Dark.svg" alt="Hedera" width={86} height={17} className="dark:hidden" />
        <Image
          src="/Hedera-Wordmark-Lockup-White.svg"
          alt="Hedera"
          width={86}
          height={17}
          className="hidden dark:block"
        />
      </a>
      <span aria-hidden="true">and</span>
      <a
        href="https://ens.domains"
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center opacity-80 hover:opacity-100"
      >
        <Image src="/ENS-Logo-Blue.svg" alt="ENS" width={54} height={17} />
      </a>
    </div>
  );
}
