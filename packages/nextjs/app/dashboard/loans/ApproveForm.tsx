"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Approves one loan's exact terms. The underwriter's approval token is typed
 * here each time and sent once; it is never stored.
 */
export function ApproveForm({ loanId, decisionHash }: { loanId: string; decisionHash: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function approve(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/namelien/loans/${loanId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decisionHash, approvalToken: token }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Approval failed");
      setToken("");
      setOpen(false);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Approval failed");
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 px-6 bg-[#2F49F5] text-white text-[15px] font-medium cursor-pointer hover:bg-[#2238D4]"
      >
        Approve
      </button>
    );

  return (
    <form onSubmit={approve} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1.5 text-sm text-[#6B6B6B]">
        Approval token
        <input
          type="password"
          autoComplete="off"
          required
          minLength={32}
          value={token}
          onChange={event => setToken(event.target.value)}
          className="min-h-11 w-72 px-3 border border-[#CFCFCF] text-[#0E0E0E] font-mono text-sm focus:outline-2 focus:outline-[#2F49F5]"
        />
      </label>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="min-h-11 px-5 border border-[#E6E6E6] bg-white text-[15px] cursor-pointer"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={busy}
        className="min-h-11 px-6 bg-[#2F49F5] text-white text-[15px] font-medium cursor-pointer disabled:opacity-60"
      >
        {busy ? "Approving…" : "Confirm"}
      </button>
      {error && (
        <p role="alert" className="basis-full m-0 text-sm text-[#B42318]">
          {error}
        </p>
      )}
    </form>
  );
}
