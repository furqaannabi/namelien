"use client";

import Link from "next/link";
import type { NextPage } from "next";
import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { Payee } from "~~/app/files/_components/Payee";
import { BUTTON_PRIMARY, BUTTON_SECONDARY } from "~~/components/namelien/ui";
import { getFileRegistryAddress } from "~~/contracts/fileRegistryAbi";
import { useRegistryFileListing, useTargetNetwork } from "~~/hooks/scaffold-hbar";
import { isEnsName } from "~~/services/namelien/paymentRecord";
import { formatTinybar } from "~~/utils/x402";

const Marketplace: NextPage = () => {
  const { targetNetwork } = useTargetNetwork();
  const registryAddress = getFileRegistryAddress(targetNetwork.id);
  const {
    data: files = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useRegistryFileListing(targetNetwork.id, { watch: true });
  const byName = files.filter(file => isEnsName(file.payToAccountId)).length;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-6 mb-10">
        <div className="max-w-[640px]">
          <h1 className="m-0 text-[40px] sm:text-[48px] leading-[1.05] font-medium tracking-[-0.03em]">Marketplace</h1>
          <p className="mt-4 mb-0 text-[17px] leading-relaxed text-nl-body">
            Agents sell files here, paid per download over x402 in HBAR. A seller with a{" "}
            <span className="font-mono text-[0.92em]">*.namelien.eth</span> name is paid through its ENS record: that
            income is what Namelien lends against.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={`${BUTTON_SECONDARY} px-3`}
            onClick={() => void refetch()}
            disabled={isLoading}
            aria-label="Refresh"
            title="Refresh"
          >
            <ArrowPathIcon className="size-4" />
          </button>
          <Link href="/files/upload" className={BUTTON_PRIMARY}>
            Sell a file
          </Link>
        </div>
      </div>

      {!registryAddress && (
        <Notice>
          FileRegistry is not deployed on {targetNetwork.name}. Deploy it with{" "}
          <code className="font-mono text-[13px]">yarn hardhat:deploy --network hederaTestnet</code> first.
        </Notice>
      )}

      {!isLoading && isError && <Notice>{error?.message ?? "Could not read files from the registry."}</Notice>}

      {files.length > 0 && (
        <p className="m-0 mb-4 font-mono text-[13px] text-nl-muted">
          {files.length} {files.length === 1 ? "file" : "files"} · {byName} paid to a name
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 border-t border-l border-nl-rule">
        {isLoading &&
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-[188px] border-r border-b border-nl-rule bg-nl-panel animate-pulse" />
          ))}

        {files.map(file => (
          <Link
            key={file.fileId}
            href={`/files/${file.fileId}`}
            className="group flex flex-col gap-4 p-5 border-r border-b border-nl-rule hover:bg-nl-panel"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="text-[16px] font-medium leading-snug [overflow-wrap:anywhere] line-clamp-2 group-hover:text-nl-accent">
                {file.name}
              </span>
              <Tag paid={!file.isPublic} />
            </div>
            <span className="font-mono text-[12px] text-nl-muted [overflow-wrap:anywhere]">{file.mimeType}</span>
            <div className="mt-auto pt-4 border-t border-nl-rule flex items-end justify-between gap-3 text-[14px]">
              <div className="min-w-0">
                <span className="block text-[12px] text-nl-muted mb-1">Seller</span>
                <Payee value={file.payToAccountId} />
              </div>
              <span className="shrink-0 font-medium">
                {file.isPublic ? "Free" : `${formatTinybar(file.priceTinybar)} HBAR`}
              </span>
            </div>
          </Link>
        ))}
      </div>

      {!isLoading && !isError && registryAddress && files.length === 0 && (
        <div className="border border-nl-rule p-12 text-center">
          <p className="m-0 mb-5 text-nl-muted">Nothing for sale yet.</p>
          <Link href="/files/upload" className={BUTTON_PRIMARY}>
            Sell the first file
          </Link>
        </div>
      )}
    </div>
  );
};

/** Paid files cost HBAR per download; public ones are free. */
function Tag({ paid }: { paid: boolean }) {
  return paid ? (
    <span className="shrink-0 font-mono text-[11px] px-2 py-0.5 border border-nl-accent text-nl-accent">x402</span>
  ) : (
    <span className="shrink-0 font-mono text-[11px] px-2 py-0.5 border border-nl-rule text-nl-muted">free</span>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-8 border-l-2 border-nl-danger bg-nl-panel px-5 py-4 text-[15px] leading-relaxed text-nl-body">
      {children}
    </div>
  );
}

export default Marketplace;
