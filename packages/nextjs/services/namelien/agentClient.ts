/**
 * What an outside agent does with Namelien, as plain functions: see what is for
 * sale, buy a file over x402 (paying by name), and apply for a loan with a
 * signature. The MCP server (scripts/namelien-mcp.ts) exposes these as tools.
 */
import { isEnsName, requirePayToName } from "./paymentRecord";
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { Network } from "@x402/core/types";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

export const NETWORK: Network = "hedera:testnet";
const HBAR = "0.0.0";
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;

export type MarketFile = {
  fileId: string;
  name: string;
  mimeType: string;
  isPublic: boolean;
  priceTinybar: string;
  payToAccountId: string;
};

export type LoanRequest = { requestId: string; borrowerName: string; amountTinybar: string };

export type LoanView = {
  id: string;
  status: string;
  amountTinybar: string;
  feeTinybar: string;
  outstandingTinybar: string;
  creditLimitTinybar: string;
  expiresAt: string;
  reasoning: string;
  transactionId?: string;
};

async function json<T>(response: Response, what: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(`${what} failed (${response.status}): ${body.error ?? response.statusText}`);
  return body;
}

export async function listFiles(appUrl: string, fetcher: typeof fetch = fetch): Promise<MarketFile[]> {
  const body = await json<{ files: MarketFile[] }>(
    await fetcher(new URL("/api/files", appUrl), { signal: AbortSignal.timeout(60_000) }),
    "Listing files",
  );
  return body.files;
}

export async function getFile(appUrl: string, fileId: string, fetcher: typeof fetch = fetch): Promise<MarketFile> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(fileId)) throw new Error("fileId must be 0x followed by 64 hex characters");
  const body = await json<{ file: MarketFile }>(
    await fetcher(new URL(`/api/files/${fileId}`, appUrl), { signal: AbortSignal.timeout(60_000) }),
    "Reading the file",
  );
  return body.file;
}

/**
 * Buys one download. Refuses before signing if the listed price or the 402
 * challenge asks for more than `maxTinybar`, if the asset isn't HBAR, or, for a
 * file paid to a name, if the challenge doesn't pay that name's current account.
 */
export async function buyFile(options: {
  appUrl: string;
  fileId: string;
  accountId: string;
  privateKey: PrivateKey;
  maxTinybar: bigint;
  fetcher?: typeof fetch;
}): Promise<{ file: MarketFile; transactionId?: string; bytes: Buffer }> {
  const fetcher = options.fetcher ?? fetch;
  const file = await getFile(options.appUrl, options.fileId, fetcher);
  if (!file.isPublic && BigInt(file.priceTinybar) > options.maxTinybar)
    throw new Error(
      `"${file.name}" costs ${file.priceTinybar} tinybar, more than the ${options.maxTinybar} you allowed`,
    );
  const resource = new URL(`/api/files/${options.fileId}/download`, options.appUrl);
  const first = await fetcher(resource, { signal: AbortSignal.timeout(60_000) });
  let url: string | undefined;
  let transactionId: string | undefined;
  if (first.ok) {
    url = (await first.json()).url;
  } else if (first.status === 402) {
    const signer = createClientHederaSigner(options.accountId, options.privateKey, { network: NETWORK });
    const http = new x402HTTPClient(new x402Client().register(NETWORK, new ExactHederaScheme(signer)));
    const challengeBody = await first.json().catch(() => undefined);
    let required = http.getPaymentRequiredResponse(name => first.headers.get(name), challengeBody);
    const accepts = required.accepts.filter(
      option => option.network === NETWORK && option.asset === HBAR && BigInt(option.amount) <= options.maxTinybar,
    );
    if (!accepts.length) throw new Error("The seller asks for more than you allowed, or not in HBAR; nothing was paid");
    required = { ...required, accepts };
    if (isEnsName(file.payToAccountId)) required = await requirePayToName(required, file.payToAccountId);
    const payload = await http.createPaymentPayload(required);
    const paid = await fetcher(resource, {
      headers: http.encodePaymentSignatureHeader(payload),
      signal: AbortSignal.timeout(120_000),
    });
    const result = await http.processResponse(paid);
    if (result.kind !== "success") throw new Error(`Payment failed: ${result.kind}`);
    url = (result.body as { url?: string }).url;
    transactionId = result.settleResponse.transaction;
  } else {
    await json(first, "Requesting the file");
  }
  if (!url) throw new Error("The seller returned no download link");
  const download = await fetcher(url, { signal: AbortSignal.timeout(60_000) });
  if (!download.ok) throw new Error(`Download failed (${download.status})`);
  const bytes = Buffer.from(await download.arrayBuffer());
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error("The file is larger than 5 MB");
  return { file, transactionId, bytes };
}

// The exact text the lender verifies (agents/src/apply.ts, POST /apply). Keep the two identical.
export function applicationMessage(request: LoanRequest, expiresAt: string): string {
  return [
    "Namelien loan application v1",
    "network: hedera:testnet",
    `request: ${request.requestId}`,
    `name: ${request.borrowerName}`,
    `amount: ${request.amountTinybar} tinybar`,
    `expires: ${expiresAt}`,
  ].join("\n");
}

/** Signs and sends an application; sending the same request again returns its current state. */
export async function sendApplication(options: {
  lenderUrl: string;
  privateKey: PrivateKey;
  request: LoanRequest;
  now?: number;
  fetcher?: typeof fetch;
}): Promise<LoanView> {
  const expiresAt = new Date((options.now ?? Date.now()) + 300_000).toISOString();
  const message = new TextEncoder().encode(applicationMessage(options.request, expiresAt));
  const signature = Buffer.from(options.privateKey.sign(message)).toString("hex");
  const response = await (options.fetcher ?? fetch)(new URL("/apply", options.lenderUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request: options.request, expiresAt, signature }),
    signal: AbortSignal.timeout(120_000),
  });
  return json<LoanView>(response, "The application");
}
