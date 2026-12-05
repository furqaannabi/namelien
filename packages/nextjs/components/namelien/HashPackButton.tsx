"use client";

import { useEffect, useRef, useState } from "react";
import { hederaNamespace } from "@hashgraph/hedera-wallet-connect";
import { useAppKit } from "@reown/appkit/react";
import { useHederaWalletConnect } from "~~/services/web3/hederaWalletConnect";
import { getParsedError, notification } from "~~/utils/scaffold-hbar";

/** Connect HashPack (native Hedera namespace), in Namelien's style. */
export function HashPackButton() {
  const { open } = useAppKit();
  const { accountId, isConnected, isBusy, disconnectWallet } = useHederaWalletConnect();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  if (!isConnected)
    return (
      <button
        type="button"
        disabled={isBusy}
        onClick={() =>
          void open({ view: "Connect", namespace: hederaNamespace }).catch(e => notification.error(getParsedError(e)))
        }
        className="min-h-9 px-4 bg-nl-accent-fill text-white text-[14px] font-medium hover:bg-nl-accent-hover disabled:opacity-50"
      >
        Connect HashPack
      </button>
    );

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
        className="inline-flex items-center gap-2 min-h-9 px-3 border border-nl-rule text-[14px] hover:border-nl-rule-strong"
      >
        <span className="size-2 bg-nl-good" aria-hidden="true" />
        <span className="font-mono">{accountId ?? "Connected"}</span>
      </button>
      {menu && (
        <div className="absolute right-0 mt-2 w-60 z-50 border border-nl-rule bg-nl-bg shadow-[0_12px_32px_-12px_rgba(0,0,0,0.3)] text-[14px]">
          <p className="m-0 px-4 py-3 border-b border-nl-rule text-nl-muted">Connected with HashPack</p>
          <button
            type="button"
            className="block w-full text-left px-4 py-2.5 hover:bg-nl-panel"
            onClick={() => {
              if (accountId) void navigator.clipboard?.writeText(accountId);
              setMenu(false);
            }}
          >
            Copy account ID
          </button>
          <button
            type="button"
            disabled={isBusy}
            className="block w-full text-left px-4 py-2.5 text-nl-danger hover:bg-nl-panel"
            onClick={() => {
              setMenu(false);
              void disconnectWallet();
            }}
          >
            {isBusy ? "Disconnecting…" : "Disconnect"}
          </button>
        </div>
      )}
    </div>
  );
}
