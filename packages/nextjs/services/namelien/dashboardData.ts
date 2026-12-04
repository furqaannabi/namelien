/**
 * Server-only reads for the operator dashboard. Both services bind to
 * 127.0.0.1 and need bearer tokens, which stay here and never reach the browser.
 */
import { type AuditEvent, BORROWER_NAME_RE, type Borrower, type Loan } from "./dashboard";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const TIMEOUT_MS = 15_000;

function setting(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

async function getJson(url: URL, token: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: response.status, body: await response.json().catch(() => undefined) };
}

/** One borrower from the ENS adapter; `null` when the name is not issued. */
export async function getBorrower(name: string): Promise<Result<Borrower | null>> {
  const base = setting("NAMELIEN_ADAPTER_URL");
  const token = setting("NAMELIEN_ADAPTER_TOKEN");
  if (!base || !token) return { ok: false, error: "ENS adapter not configured" };
  try {
    const url = new URL(base);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/${encodeURIComponent(name)}`;
    const { status, body } = await getJson(url, token);
    if (status === 404) return { ok: true, value: null };
    if (status !== 200) return { ok: false, error: `ENS adapter answered ${status}` };
    return { ok: true, value: body as Borrower };
  } catch {
    return { ok: false, error: "ENS adapter is not running" };
  }
}

/** Loans and audit events from the underwriting service. */
export async function getLoans(): Promise<Result<{ loans: Loan[]; events: AuditEvent[] }>> {
  const base = setting("NAMELIEN_API_URL");
  const token = setting("NAMELIEN_API_TOKEN");
  if (!base || !token) return { ok: false, error: "Underwriter not configured" };
  try {
    const { status, body } = await getJson(new URL("/loans", base), token);
    if (status !== 200) return { ok: false, error: `Underwriter answered ${status}` };
    const value = body as { loans?: Loan[]; events?: AuditEvent[] };
    return { ok: true, value: { loans: value.loans ?? [], events: value.events ?? [] } };
  } catch {
    return { ok: false, error: "Underwriter is not running" };
  }
}

/** Borrower names to show: NAMELIEN_DASHBOARD_NAMES plus any name with a loan. */
export function dashboardNames(loans: Loan[]): string[] {
  const configured = (setting("NAMELIEN_DASHBOARD_NAMES") ?? "").split(",").map(name => name.trim().toLowerCase());
  const names = [...configured, ...loans.map(loan => loan.request.borrowerName)];
  return [...new Set(names.filter(name => BORROWER_NAME_RE.test(name)))].sort();
}

export function underwriterUrl(): string | undefined {
  return setting("NAMELIEN_API_URL");
}
