"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { NextPage } from "next";
import { type Address, type Hex, toHex } from "viem";
import { ArrowUpTrayIcon } from "@heroicons/react/24/outline";
import { BUTTON_PRIMARY, HINT, INPUT, LABEL } from "~~/components/namelien/ui";
import {
  FILE_REGISTRY_ABI,
  computeFileId,
  getFileRegistryAddress,
  getFileRegistryHederaContractId,
} from "~~/contracts/fileRegistryAbi";
import { useHederaEvmAddress, useTargetNetwork } from "~~/hooks/scaffold-hbar";
import { waitForHederaTransaction, writeContractViaNativeProvider } from "~~/services/web3/hederaContractWrite";
import { useHederaWalletConnect } from "~~/services/web3/hederaWalletConnect";
import { getParsedError, notification } from "~~/utils/scaffold-hbar";
import { hbarToTinybar } from "~~/utils/x402";

const HEDERA_ID_RE = /^\d+\.\d+\.\d+$/;
// A Namelien borrower is paid through its name, so payments follow its ENS payment record.
const ENS_NAME_RE = /^(?=.{1,253}$)[a-z0-9]+(?:[-.][a-z0-9]+)*\.eth$/;

/** SHA-256 of a file's bytes, as a `bytes32` hex string for on-chain integrity. */
async function sha256Hex(file: File): Promise<Hex> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return toHex(new Uint8Array(digest));
}

const UploadFile: NextPage = () => {
  const router = useRouter();
  const { isConnected, hederaAccountId, hasHederaSession, provider } = useHederaWalletConnect();
  const { targetNetwork } = useTargetNetwork();
  const { evmAddress, isLoading: resolvingEvmAddress } = useHederaEvmAddress(hederaAccountId, targetNetwork.id);

  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [priceHbar, setPriceHbar] = useState("1");
  const [payTo, setPayTo] = useState("");
  const [busy, setBusy] = useState(false);

  const registryAddress = getFileRegistryAddress(targetNetwork.id);
  const registryHederaContractId = getFileRegistryHederaContractId(targetNetwork.id);
  const effectivePayTo = payTo || hederaAccountId || "";
  const ownerEvmAddress = evmAddress as Address | undefined;

  const priceError = useMemo(() => {
    if (isPublic) return null;
    try {
      const tinybar = hbarToTinybar(priceHbar);
      if (tinybar <= 0n) return "Private files need a price above 0";
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Invalid price";
    }
  }, [isPublic, priceHbar]);

  const canSubmit =
    !!file &&
    !!name.trim() &&
    !!hederaAccountId &&
    !!ownerEvmAddress &&
    !!registryAddress &&
    !priceError &&
    !busy &&
    hasHederaSession;

  const handleFile = (next: File | null) => {
    setFile(next);
    if (next && !name.trim()) setName(next.name);
  };

  const handleSubmit = async () => {
    if (!file || !hederaAccountId || !ownerEvmAddress || !registryAddress || !provider) return;

    const payToTrimmed = effectivePayTo.trim();
    if (!HEDERA_ID_RE.test(payToTrimmed) && !ENS_NAME_RE.test(payToTrimmed)) {
      notification.error("Enter a payout account id (e.g. 0.0.1234) or a name like bob.namelien.eth");
      return;
    }

    let priceTinybar: bigint;
    try {
      priceTinybar = isPublic ? 0n : hbarToTinybar(priceHbar);
    } catch (e) {
      notification.error(e instanceof Error ? e.message : "Invalid price");
      return;
    }

    setBusy(true);
    const toastId = notification.loading("Requesting upload URL…");
    try {
      const uploadRes = await fetch("/api/files/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), mimeType: file.type || "application/octet-stream" }),
      });
      const uploadData = (await uploadRes.json()) as {
        objectKey?: string;
        uploadUrl?: string;
        contentType?: string;
        error?: string;
      };
      if (!uploadRes.ok || !uploadData.uploadUrl || !uploadData.objectKey) {
        throw new Error(uploadData.error ?? "Failed to get upload URL");
      }

      notification.remove(toastId);
      const hashToastId = notification.loading("Uploading file…");
      const contentHash = await sha256Hex(file);
      const putRes = await fetch(uploadData.uploadUrl, {
        method: "PUT",
        headers: { "content-type": uploadData.contentType ?? "application/octet-stream" },
        body: file,
      });
      notification.remove(hashToastId);
      if (!putRes.ok) throw new Error(`Upload failed (status ${putRes.status})`);

      const registerToastId = notification.loading("Confirm registration in your wallet…");
      const objectKey = uploadData.objectKey;
      const registerArgs = [
        objectKey,
        payToTrimmed,
        priceTinybar,
        isPublic,
        contentHash,
        name.trim(),
        file.type || "application/octet-stream",
      ] as const;

      const { transactionId } = await writeContractViaNativeProvider({
        provider,
        hederaAccountId,
        chainId: targetNetwork.id,
        contractAddress: registryAddress,
        hederaContractId: registryHederaContractId,
        abi: FILE_REGISTRY_ABI,
        functionName: "registerFile",
        fnArgs: registerArgs,
      });
      await waitForHederaTransaction(transactionId, targetNetwork.id);
      notification.remove(registerToastId);
      notification.success("File registered!");

      const fileId = computeFileId(ownerEvmAddress, objectKey);
      router.push(`/files/${fileId}`);
    } catch (e) {
      notification.remove(toastId);
      notification.error(getParsedError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_300px] gap-x-14 gap-y-10 items-start">
      <div className="min-w-0 max-w-[640px]">
        <h1 className="m-0 text-[40px] sm:text-[48px] leading-[1.05] font-medium tracking-[-0.03em]">Sell a file</h1>
        <p className="mt-4 mb-10 text-[17px] leading-relaxed text-nl-body">
          The file goes to private storage; only its hash and terms go on-chain. Buyers pay per download over x402.
        </p>

        {!registryAddress && (
          <div className="mb-8 border-l-2 border-nl-danger bg-nl-panel px-5 py-4 text-[15px] text-nl-body">
            FileRegistry is not deployed on {targetNetwork.name}. Run <code className="font-mono">yarn deploy</code> (or
            set <code className="font-mono">NEXT_PUBLIC_FILE_REGISTRY_ADDRESS</code>) and reload.
          </div>
        )}

        <div className="flex flex-col gap-7">
          <Field label="File">
            <input
              type="file"
              className="w-full text-[14px] text-nl-muted border border-dashed border-nl-rule-strong p-4 file:mr-4 file:min-h-9 file:px-4 file:border file:border-nl-rule file:bg-nl-bg file:text-nl-ink file:text-[14px] file:cursor-pointer"
              onChange={e => handleFile(e.target.files?.[0] ?? null)}
            />
          </Field>

          <Field label="Name buyers see">
            <input
              type="text"
              className={INPUT}
              placeholder="my-dataset.csv"
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>

          <fieldset className="m-0 p-0 border-0">
            <legend className={`${LABEL} mb-2`}>Who can download</legend>
            <div className="grid grid-cols-2 border border-nl-rule">
              {[
                { free: true, title: "Anyone, free", hint: "No payment" },
                { free: false, title: "Buyers who pay", hint: "x402, per download" },
              ].map(option => {
                const selected = isPublic === option.free;
                return (
                  <button
                    key={option.title}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setIsPublic(option.free)}
                    className={`text-left px-4 py-3 first:border-r border-nl-rule ${
                      selected ? "bg-nl-tint outline-2 outline-nl-accent -outline-offset-2" : "hover:bg-nl-panel"
                    }`}
                  >
                    <span className="block text-[15px] font-medium">{option.title}</span>
                    <span className="block text-[13px] text-nl-muted">{option.hint}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {!isPublic && (
            <Field
              label="Price per download (HBAR)"
              hint={
                priceError
                  ? undefined
                  : 'There is no "only me" option: make a file effectively private by pricing it high.'
              }
            >
              <input
                type="text"
                inputMode="decimal"
                className={`${INPUT} ${priceError ? "border-nl-danger" : ""}`}
                value={priceHbar}
                onChange={e => setPriceHbar(e.target.value)}
              />
              {priceError && <span className="text-[13px] text-nl-danger">{priceError}</span>}
            </Field>
          )}

          <Field
            label="Paid to"
            hint={
              hederaAccountId
                ? `Defaults to your account ${hederaAccountId}. Enter your name.namelien.eth to be paid through your name.`
                : "A Hedera account (0.0.x) or a name like you.namelien.eth."
            }
          >
            <input
              type="text"
              className={`${INPUT} font-mono text-[14px]`}
              placeholder={hederaAccountId ?? "0.0.1234 or you.namelien.eth"}
              value={payTo}
              onChange={e => setPayTo(e.target.value)}
            />
          </Field>

          <div className="flex flex-col gap-3 pt-2">
            <button className={BUTTON_PRIMARY} disabled={!canSubmit} onClick={handleSubmit}>
              <ArrowUpTrayIcon className="size-4" />
              {busy ? "Working…" : "Upload and register"}
            </button>
            {!isConnected && <p className={`${HINT} m-0`}>Connect HashPack at the top to register files.</p>}
            {isConnected && !hasHederaSession && (
              <p className="m-0 text-[13px] text-nl-danger">Reconnect HashPack to approve native Hedera signing.</p>
            )}
            {isConnected && hasHederaSession && !ownerEvmAddress && !resolvingEvmAddress && (
              <p className="m-0 text-[13px] text-nl-danger">
                This account has no EVM alias on {targetNetwork.name}. Use an ECDSA testnet account.
              </p>
            )}
          </div>
        </div>
      </div>

      <aside className="border border-nl-rule p-6 text-[14px] leading-relaxed text-nl-body">
        <h2 className="m-0 mb-4 text-[16px] font-medium text-nl-ink">What happens</h2>
        <ol className="m-0 pl-5 list-decimal flex flex-col gap-2.5">
          <li>The file is uploaded to private storage through a short-lived link.</li>
          <li>HashPack asks you to sign one FileRegistry transaction with its hash, price and payee.</li>
          <li>It appears in the marketplace. Each paid download settles in HBAR to the payee.</li>
        </ol>
        <p className="mt-5 mb-0 pt-5 border-t border-nl-rule">
          Paid to a <span className="font-mono text-[0.92em]">*.namelien.eth</span> name, your sales count as revenue
          you can{" "}
          <Link href="/mcp#borrowing" className="underline">
            borrow against
          </Link>
          .
        </p>
      </aside>
    </div>
  );
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className={LABEL}>{label}</span>
      {children}
      {hint && <span className={HINT}>{hint}</span>}
    </label>
  );
}

export default UploadFile;
