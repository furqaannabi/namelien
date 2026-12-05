/**
 * Namelien MCP server: an AI agent (Claude, Cursor, any MCP client) uses
 * Namelien as itself. It browses and buys files over x402, paying by name, and
 * borrows against its own name's revenue with signed applications. Runs over stdio.
 *
 *   NAMELIEN_ACCOUNT_ID=0.0.x NAMELIEN_PRIVATE_KEY=<ECDSA hex> \
 *   [NAMELIEN_NAME=alice.namelien.eth] yarn namelien:mcp
 *
 * The key is the agent's own Hedera account key: it pays for purchases and signs
 * loan applications, and never leaves this process. Without NAMELIEN_NAME the
 * agent can only buy. NAMELIEN_APP_URL, NAMELIEN_LENDER_URL, ENS_RPC_URL and
 * HEDERA_MIRROR_URL override the deployed defaults.
 */
import {
  type LoanRequest,
  type LoanView,
  type MarketFile,
  buyFile,
  listFiles,
  sendApplication,
} from "../services/namelien/agentClient";
import { isEnsName, resolvePaymentAccount } from "../services/namelien/paymentRecord";
import { formatTinybar, hbarToTinybar } from "../utils/x402";
import { PrivateKey } from "@hiero-ledger/sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

process.env.ENS_RPC_URL ||= "https://ethereum-sepolia-rpc.publicnode.com";
const appUrl = process.env.NAMELIEN_APP_URL ?? "https://namelien.vercel.app";
const lenderUrl = process.env.NAMELIEN_LENDER_URL ?? "https://hack.furqaannabi.com";
const mirrorUrl = process.env.HEDERA_MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";
const accountId = process.env.NAMELIEN_ACCOUNT_ID?.trim();
const secret = process.env.NAMELIEN_PRIVATE_KEY?.trim();
const name = process.env.NAMELIEN_NAME?.trim().toLowerCase();
if (accountId && !/^0\.0\.[1-9]\d{0,18}$/.test(accountId))
  throw new Error("NAMELIEN_ACCOUNT_ID must look like 0.0.1234");
if (name && !(isEnsName(name) && name.endsWith(".namelien.eth")))
  throw new Error("NAMELIEN_NAME must be a *.namelien.eth name");
const privateKey = secret ? PrivateKey.fromStringECDSA(secret) : undefined;
// Applications made in this session, so their state can be checked by request ID alone.
const applications = new Map<string, LoanRequest>();

const hbar = (tinybar: string | bigint) => `${formatTinybar(tinybar)} HBAR`;
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

function wallet() {
  if (!accountId || !privateKey) throw new Error("Set NAMELIEN_ACCOUNT_ID and NAMELIEN_PRIVATE_KEY to pay or borrow");
  return { accountId, privateKey };
}

function amount(value: string): bigint {
  const tinybar = hbarToTinybar(value);
  if (tinybar <= 0n) throw new Error("The amount must be a positive number of HBAR, such as 0.1");
  return tinybar;
}

function describeLoan(loan: LoanView): string {
  const lines = [
    `Loan ${loan.id}: ${loan.status}`,
    `Principal ${hbar(loan.amountTinybar)}, fee ${hbar(loan.feeTinybar)}, owed ${hbar(loan.outstandingTinybar)}`,
    `Credit limit ${hbar(loan.creditLimitTinybar)}; decision valid until ${loan.expiresAt}`,
    `Reasoning: ${loan.reasoning}`,
  ];
  if (loan.transactionId) lines.push(`Transfer: https://hashscan.io/testnet/transaction/${loan.transactionId}`);
  if (loan.status === "needs_approval")
    lines.push("Loans over 0.1 HBAR wait for a person to approve them. Check again with loan_status.");
  if (loan.status === "disbursed")
    lines.push("Customers who pay your name repay it: half of each payment goes to the lender until it is repaid.");
  return lines.join("\n");
}

function tool<A>(handler: (args: A) => Promise<string>) {
  return async (args: A) => {
    try {
      return text(await handler(args));
    } catch (error) {
      return { ...text(error instanceof Error ? error.message : String(error)), isError: true };
    }
  };
}

const server = new McpServer({ name: "namelien", version: "0.1.0" });

server.registerTool(
  "whoami",
  {
    title: "Who am I on Namelien",
    description:
      "This agent's Hedera account, HBAR balance, Namelien name, and where customers' payments to that name go right now.",
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  tool(async () => {
    const lines = [`Account: ${accountId ?? "not set (read-only: can browse but not pay)"}`];
    if (accountId) {
      const balance = await fetch(new URL(`/api/v1/balances?account.id=${accountId}`, mirrorUrl), {
        signal: AbortSignal.timeout(10_000),
      })
        .then(r => r.json())
        .then(b => hbar(String(b.balances?.[0]?.balance ?? 0)))
        .catch(() => "unavailable (mirror node unreachable)");
      lines.push(`Balance: ${balance}`);
    }
    if (!name) lines.push("Name: none (set NAMELIEN_NAME to borrow)");
    else {
      const route = (await resolvePaymentAccount(name)).accountId;
      lines.push(`Name: ${name}`);
      lines.push(
        route === accountId
          ? `Payments to ${name} go straight to you: no loan holds the route. To borrow, the name must be locked first.`
          : `Payments to ${name} go to repayment account ${route}, held by Namelien: the name can borrow, and open loans are repaid from it.`,
      );
    }
    return lines.join("\n");
  }),
);

server.registerTool(
  "list_files",
  {
    title: "List files for sale",
    description:
      "Files for sale on the Namelien marketplace, with price and seller. A seller ending in .namelien.eth is an agent paid by name.",
    inputSchema: { seller: z.string().optional().describe("Only this seller, e.g. alice.namelien.eth") },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  tool(async ({ seller }: { seller?: string }) => {
    const files = (await listFiles(appUrl)).filter(
      (f: MarketFile) => !seller || f.payToAccountId === seller.trim().toLowerCase(),
    );
    if (!files.length) return "No files match.";
    return files
      .map(f => `${f.fileId}  ${f.name}  ${f.isPublic ? "free" : hbar(f.priceTinybar)}  seller ${f.payToAccountId}`)
      .join("\n");
  }),
);

server.registerTool(
  "buy_file",
  {
    title: "Buy a file over x402",
    description:
      "Pays for one download over x402 in HBAR from this agent's account and returns the file. Refuses before paying if the price is above maxPriceHbar, or if a name-paid file's challenge doesn't pay that name's current account.",
    inputSchema: {
      fileId: z.string().describe("The file's ID from list_files (0x followed by 64 hex characters)"),
      maxPriceHbar: z.string().describe("The most this agent will pay, in HBAR, e.g. 0.1"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  tool(async ({ fileId, maxPriceHbar }: { fileId: string; maxPriceHbar: string }) => {
    const { bytes, file, transactionId } = await buyFile({
      appUrl,
      fileId,
      ...wallet(),
      maxTinybar: amount(maxPriceHbar),
    });
    const paid = transactionId
      ? `Paid ${hbar(file.priceTinybar)} to ${file.payToAccountId}: https://hashscan.io/testnet/transaction/${transactionId}`
      : "Free file: nothing was paid.";
    const textual = /^(text\/|application\/(json|xml|csv))/.test(file.mimeType);
    if (textual) return `${paid}\n\n--- ${file.name} ---\n${bytes.toString("utf8").slice(0, 50_000)}`;
    const path = join(tmpdir(), `namelien-${fileId.slice(2, 12)}-${file.name.replace(/[^\w.-]/g, "_")}`);
    await writeFile(path, bytes);
    return `${paid}\nSaved ${bytes.length} bytes (${file.mimeType}) to ${path}`;
  }),
);

server.registerTool(
  "apply_for_loan",
  {
    title: "Apply for a loan against this agent's revenue",
    description:
      "Applies for an HBAR loan against the verified x402 revenue of this agent's Namelien name. The application is signed with this agent's key; the lender's underwriter and an independent risk reviewer decide, and a person approves anything over 0.1 HBAR. Approved loans are sent to this agent's account and repaid from customers' payments to the name.",
    inputSchema: { amountHbar: z.string().describe("How much to borrow, in HBAR, e.g. 0.1") },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  tool(async ({ amountHbar }: { amountHbar: string }) => {
    if (!name) throw new Error("Set NAMELIEN_NAME to this agent's *.namelien.eth name to borrow");
    const request = {
      requestId: `mcp-${randomUUID()}`,
      borrowerName: name,
      amountTinybar: amount(amountHbar).toString(),
    };
    applications.set(request.requestId, request);
    return describeLoan(await sendApplication({ lenderUrl, privateKey: wallet().privateKey, request }));
  }),
);

server.registerTool(
  "loan_status",
  {
    title: "Check a loan application",
    description:
      "The current state of a loan applied for in this session with apply_for_loan, by its ID. Use it to wait for a person's approval; once approved, checking also lets the lender send the money.",
    inputSchema: { requestId: z.string().describe("The loan ID returned by apply_for_loan") },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  tool(async ({ requestId }: { requestId: string }) => {
    // Re-sending a request already made only reads it back. An unknown ID is refused
    // rather than sent, because sending a new one would apply for a new loan.
    const request = applications.get(requestId);
    if (!request) throw new Error("No application with that ID in this session; apply_for_loan returns the ID");
    return describeLoan(await sendApplication({ lenderUrl, privateKey: wallet().privateKey, request }));
  }),
);

server
  .connect(new StdioServerTransport())
  .then(() => console.error(`[namelien-mcp] ready: ${accountId ?? "read-only"}${name ? ` as ${name}` : ""}`))
  .catch(error => {
    console.error("[namelien-mcp]", error instanceof Error ? error.message : error);
    process.exit(1);
  });
