"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { NextPage } from "next";
import { ArrowDownTrayIcon, ArrowLeftIcon, CommandLineIcon } from "@heroicons/react/24/outline";
import { Payee } from "~~/app/files/_components/Payee";
import { CodeBlock } from "~~/components/namelien/McpSetup";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, HINT, INPUT } from "~~/components/namelien/ui";
import {
  FILE_REGISTRY_ABI,
  getFileRegistryAddress,
  getFileRegistryHederaContractId,
} from "~~/contracts/fileRegistryAbi";
import { useHederaEvmAddress, useTargetNetwork } from "~~/hooks/scaffold-hbar";
import { isEnsName } from "~~/services/namelien/paymentRecord";
import { waitForHederaTransaction, writeContractViaNativeProvider } from "~~/services/web3/hederaContractWrite";
import { useHederaWalletConnect } from "~~/services/web3/hederaWalletConnect";
import { payAndGetDownloadUrl } from "~~/services/x402/client";
import { getParsedError, notification } from "~~/utils/scaffold-hbar";
import { formatTinybar, hbarToTinybar } from "~~/utils/x402";

type PublicFile = {
  fileId: string;
  name: string;
  mimeType: string;
  isPublic: boolean;
  priceTinybar: string;
  owner: string;
  payToAccountId: string;
  contentHash: string;
};

const FileDetail: NextPage = () => {
  const { id } = useParams<{ id: string }>();
  const { hederaAccountId, hasHederaSession, isConnected, provider } = useHederaWalletConnect();
  const { targetNetwork } = useTargetNetwork();
  const { evmAddress: ownerEvmAddress } = useHederaEvmAddress(hederaAccountId, targetNetwork.id);

  const canPay = isConnected && hasHederaSession && !!hederaAccountId;

  const [file, setFile] = useState<PublicFile | null>(null);
  const [statusLoad, setStatusLoad] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const registryAddress = getFileRegistryAddress(targetNetwork.id);
  const registryHederaContractId = getFileRegistryHederaContractId(targetNetwork.id);
  const isOwner = !!ownerEvmAddress && !!file && ownerEvmAddress.toLowerCase() === file.owner.toLowerCase();

  const resourceUrl = useMemo(
    () => (typeof window !== "undefined" && id ? `${window.location.origin}/api/files/${id}/download` : ""),
    [id],
  );

  const load = useCallback(async () => {
    if (!id) return;
    setStatusLoad("loading");
    try {
      const res = await fetch(`/api/files/${id}`);
      const data = (await res.json()) as { file?: PublicFile; error?: string };
      if (!res.ok || !data.file) {
        setMessage(data.error ?? "File not found");
        setStatusLoad("error");
        return;
      }
      setFile(data.file);
      setStatusLoad("ready");
    } catch {
      setMessage("Could not reach the server");
      setStatusLoad("error");
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const openUrl = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.rel = "noopener";
    a.click();
  };

  const handleFreeDownload = async () => {
    setDownloading(true);
    try {
      const res = await fetch(resourceUrl);
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? "Download failed");
      openUrl(data.url);
      notification.success("Download ready");
    } catch (e) {
      notification.error(getParsedError(e));
    } finally {
      setDownloading(false);
    }
  };

  const handlePaidDownload = async () => {
    if (!canPay || !hederaAccountId) {
      notification.error("Connect HashPack with an ECDSA account to pay in-browser.");
      return;
    }
    setDownloading(true);
    setReceipt(null);
    const toastId = notification.loading("Signing x402 payment…");
    try {
      const result = await payAndGetDownloadUrl({
        resourceUrl,
        hederaAccountId,
        ...(file && isEnsName(file.payToAccountId) && { payToName: file.payToAccountId }),
      });
      notification.remove(toastId);
      notification.success("Payment settled — download ready");
      if (result.transaction) setReceipt(result.transaction);
      openUrl(result.url);
    } catch (e) {
      notification.remove(toastId);
      notification.error(getParsedError(e));
    } finally {
      setDownloading(false);
    }
  };

  if (statusLoad === "loading") return <div className="h-72 max-w-[760px] bg-nl-panel animate-pulse" />;

  if (statusLoad === "error" || !file) {
    return (
      <div className="max-w-[760px]">
        <BackLink />
        <div className="border-l-2 border-nl-danger bg-nl-panel px-5 py-4 text-[15px] text-nl-body">{message}</div>
      </div>
    );
  }

  const byName = isEnsName(file.payToAccountId);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_340px] gap-x-14 gap-y-10 items-start">
      <div className="min-w-0">
        <BackLink />
        <p className="m-0 font-mono text-[13px] text-nl-muted">
          {file.isPublic ? "Free file" : "Paid per download · x402"}
        </p>
        <h1 className="mt-3 mb-0 text-[34px] sm:text-[42px] leading-[1.08] font-medium tracking-[-0.03em] [overflow-wrap:anywhere]">
          {file.name}
        </h1>

        <dl className="mt-10 mb-0 border-t border-nl-rule text-[15px]">
          <FileDetailField label="Type" value={file.mimeType} mono />
          <FileDetailField
            label="Price"
            value={file.isPublic ? "Free" : `${formatTinybar(file.priceTinybar)} HBAR per download`}
          />
          {!file.isPublic && (
            <FileDetailField label="Pays">
              <Payee value={file.payToAccountId} />
              {byName && (
                <p className="mt-1.5 mb-0 text-[13px] leading-relaxed text-nl-muted">
                  Resolved on ENS when you pay: while the seller has a loan, this goes to Namelien&apos;s repayment
                  account.
                </p>
              )}
            </FileDetailField>
          )}
          <FileDetailField label="Owner" value={file.owner} mono />
          <FileDetailField label="SHA-256" value={file.contentHash} mono />
        </dl>

        {!file.isPublic && <AgentSnippet fileId={file.fileId} resourceUrl={resourceUrl} />}

        {isOwner && registryAddress && (
          <OwnerControls
            file={file}
            onUpdated={load}
            write={async (functionName, args) => {
              if (!provider || !hederaAccountId || !registryAddress) {
                throw new Error("Connect HashPack to manage this file on-chain.");
              }
              const { transactionId } = await writeContractViaNativeProvider({
                provider,
                hederaAccountId,
                chainId: targetNetwork.id,
                contractAddress: registryAddress,
                hederaContractId: registryHederaContractId,
                abi: FILE_REGISTRY_ABI,
                functionName,
                fnArgs: args,
              });
              await waitForHederaTransaction(transactionId, targetNetwork.id);
            }}
          />
        )}
      </div>

      <aside className="lg:sticky lg:top-8 border border-nl-rule p-6 flex flex-col gap-4">
        <div>
          <span className="block text-[13px] text-nl-muted">Price</span>
          <span className="block mt-1 text-[32px] font-medium tracking-[-0.02em]">
            {file.isPublic ? "Free" : `${formatTinybar(file.priceTinybar)} HBAR`}
          </span>
        </div>
        {file.isPublic ? (
          <button className={BUTTON_PRIMARY} disabled={downloading} onClick={handleFreeDownload}>
            <ArrowDownTrayIcon className="size-4" />
            {downloading ? "Preparing…" : "Download"}
          </button>
        ) : (
          <>
            <button className={BUTTON_PRIMARY} disabled={downloading || !canPay} onClick={handlePaidDownload}>
              <ArrowDownTrayIcon className="size-4" />
              {downloading ? "Paying…" : `Pay ${formatTinybar(file.priceTinybar)} HBAR and download`}
            </button>
            {!isConnected && (
              <p className={HINT + " m-0"}>Connect HashPack at the top to pay. Every download is a new payment.</p>
            )}
            {isConnected && !hasHederaSession && (
              <p className="m-0 text-[13px] text-nl-danger">Reconnect HashPack to approve native Hedera signing.</p>
            )}
            {isConnected && hasHederaSession && !hederaAccountId && (
              <p className="m-0 text-[13px] text-nl-danger">
                HashPack gave no Hedera account ID. Use a wallet that supports the Hedera namespace.
              </p>
            )}
          </>
        )}
        {receipt && (
          <p className="m-0 text-[13px] text-nl-good [overflow-wrap:anywhere]">
            Paid ·{" "}
            <a
              href={`https://hashscan.io/testnet/transaction/${receipt}`}
              target="_blank"
              rel="noreferrer"
              className="underline font-mono"
            >
              {receipt}
            </a>
          </p>
        )}
      </aside>
    </div>
  );
};

function BackLink() {
  return (
    <Link href="/files" className="inline-flex items-center gap-1.5 mb-8 text-[14px] text-nl-muted hover:text-nl-ink">
      <ArrowLeftIcon className="size-4" /> Marketplace
    </Link>
  );
}

const FileDetailField = ({
  label,
  value,
  children,
  mono,
}: {
  label: string;
  value?: string;
  children?: ReactNode;
  mono?: boolean;
}) => (
  <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-4 py-3.5 border-b border-nl-rule">
    <dt className="text-nl-muted">{label}</dt>
    <dd className={`m-0 [overflow-wrap:anywhere] ${mono ? "font-mono text-[13px] leading-relaxed" : ""}`}>
      {children ?? value}
    </dd>
  </div>
);

/** Copy-paste command for paying via the Node agent script (machine-to-machine flow). */
const AgentSnippet = ({ fileId, resourceUrl }: { fileId: string; resourceUrl: string }) => {
  const command = `RESOURCE_URL="${resourceUrl}" \\\n  BUYER_ACCOUNT_ID=0.0.xxxx BUYER_PRIVATE_KEY=0x... \\\n  yarn x402:buy`;
  return (
    <section className="mt-12">
      <h2 className="m-0 flex items-center gap-2 text-[19px] font-medium">
        <CommandLineIcon className="size-5 text-nl-muted" /> Buy it from an agent
      </h2>
      <p className="mt-2 mb-4 text-[15px] leading-relaxed text-nl-body">
        Any x402 client can pay for this file. With the{" "}
        <Link href="/mcp" className="underline">
          Namelien MCP server
        </Link>
        , ask your agent to buy it; with the bundled Node buyer, run:
      </p>
      <CodeBlock code={command} label="terminal" />
      <p className="mt-3 mb-0 font-mono text-[12px] text-nl-muted [overflow-wrap:anywhere]">File ID {fileId}</p>
    </section>
  );
};

/** Owner-only price / visibility controls. */
const OwnerControls = ({
  file,
  write,
  onUpdated,
}: {
  file: PublicFile;
  write: (functionName: "setPrice" | "setVisibility", args: readonly unknown[]) => Promise<void>;
  onUpdated: () => void;
}) => {
  const [priceHbar, setPriceHbar] = useState(formatTinybar(file.priceTinybar));
  const [busy, setBusy] = useState<"price" | "visibility" | null>(null);

  const updatePrice = async () => {
    setBusy("price");
    const toastId = notification.loading("Updating price…");
    try {
      await write("setPrice", [file.fileId as `0x${string}`, hbarToTinybar(priceHbar)]);
      notification.remove(toastId);
      notification.success("Price updated");
      onUpdated();
    } catch (e) {
      notification.remove(toastId);
      notification.error(getParsedError(e));
    } finally {
      setBusy(null);
    }
  };

  const toggleVisibility = async () => {
    setBusy("visibility");
    const toastId = notification.loading("Updating visibility…");
    try {
      await write("setVisibility", [file.fileId as `0x${string}`, !file.isPublic]);
      notification.remove(toastId);
      notification.success("Visibility updated");
      onUpdated();
    } catch (e) {
      notification.remove(toastId);
      notification.error(getParsedError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mt-12 border border-nl-rule p-6">
      <h2 className="m-0 text-[19px] font-medium">Your file</h2>
      <p className="mt-1.5 mb-5 text-[14px] text-nl-muted">
        Changes are written to FileRegistry from your HashPack account.
      </p>
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex flex-1">
          <input
            type="text"
            inputMode="decimal"
            className={INPUT}
            value={priceHbar}
            onChange={e => setPriceHbar(e.target.value)}
            aria-label="New price in HBAR"
          />
          <button className={`${BUTTON_SECONDARY} -ml-px shrink-0`} disabled={busy !== null} onClick={updatePrice}>
            {busy === "price" ? "Saving…" : "Set price"}
          </button>
        </div>
        <button className={BUTTON_SECONDARY} disabled={busy !== null} onClick={toggleVisibility}>
          {busy === "visibility" ? "Saving…" : file.isPublic ? "Make it paid" : "Make it free"}
        </button>
      </div>
    </section>
  );
};

export default FileDetail;
