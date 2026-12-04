import { NextResponse } from "next/server";
import { underwriterUrl } from "~~/services/namelien/dashboardData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOAN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,79}$/;
const DECISION_HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Approve a loan's exact terms. The operator types the underwriter's approval
 * token for each approval: it is forwarded once and never stored or put in
 * the app's environment, so the dashboard itself cannot approve anything.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { decisionHash?: unknown; approvalToken?: unknown };
  const { decisionHash, approvalToken } = body;
  if (!LOAN_ID_RE.test(id) || typeof decisionHash !== "string" || !DECISION_HASH_RE.test(decisionHash))
    return NextResponse.json({ error: "Invalid loan" }, { status: 400 });
  if (typeof approvalToken !== "string" || approvalToken.length < 32)
    return NextResponse.json({ error: "Enter the approval token" }, { status: 400 });

  const base = underwriterUrl();
  if (!base) return NextResponse.json({ error: "Underwriter not configured" }, { status: 503 });
  try {
    const response = await fetch(new URL(`/loans/${id}/approve`, base), {
      method: "POST",
      headers: { Authorization: `Bearer ${approvalToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ decisionHash }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    const result = (await response.json().catch(() => ({}))) as { status?: string; error?: string };
    if (!response.ok)
      return NextResponse.json(
        { error: response.status === 401 ? "Wrong approval token" : (result.error ?? "Approval failed") },
        { status: response.status },
      );
    return NextResponse.json({ status: result.status });
  } catch {
    return NextResponse.json({ error: "Underwriter is not running" }, { status: 503 });
  }
}
