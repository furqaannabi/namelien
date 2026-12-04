import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { observeBorrower } from "~~/services/namelien/borrowers";
import { isEnsName } from "~~/services/namelien/paymentRecord";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function authorized(req: Request, token: string): boolean {
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Borrower evidence for the underwriting service only (server-to-server,
 * bearer `NAMELIEN_ADAPTER_TOKEN`). Never call this from a browser. Every
 * failure is a non-200, which the underwriting service treats as "do not lend".
 */
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const token = process.env.NAMELIEN_ADAPTER_TOKEN ?? "";
  if (token.length < 32) {
    return NextResponse.json({ error: "Borrower adapter is not configured" }, { status: 503, headers: NO_STORE });
  }
  if (!authorized(req, token)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const { name } = await params;
  if (!isEnsName(name)) {
    return NextResponse.json({ error: "Invalid ENS name" }, { status: 400, headers: NO_STORE });
  }

  try {
    const borrower = await observeBorrower(name);
    if (!borrower) {
      return NextResponse.json({ error: "Not a Namelien borrower" }, { status: 404, headers: NO_STORE });
    }
    return NextResponse.json(borrower, { headers: NO_STORE });
  } catch (error) {
    console.error("[api/namelien/borrowers] observation failed", error);
    return NextResponse.json({ error: "Borrower evidence unavailable" }, { status: 502, headers: NO_STORE });
  }
}
