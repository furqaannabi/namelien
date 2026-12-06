/**
 * Namelien MCP server: an AI agent (Claude, Cursor, any MCP client) uses
 * Namelien as itself. It browses and buys files over x402, paying by name, and
 * borrows against its own name's revenue with signed applications. Runs over stdio.
 *
 *   yarn namelien:mcp
 *   NAMELIEN_ACCOUNT_ID=0.0.x NAMELIEN_PRIVATE_KEY=<ECDSA hex> \
 *   [NAMELIEN_NAME=alice.namelien.eth] yarn namelien:mcp
 *
 * The key is the agent's own Hedera account key: it pays for purchases and signs
 * loan applications, and never leaves this process. Without an account in the
 * environment, the agent gets its own: on first use a key is made and saved
 * (NAMELIEN_AGENT_FILE, default ~/.namelien/agent.json), and Namelien onboards
 * it with a funded testnet wallet; claim_name adds a name. NAMELIEN_APP_URL,
 * NAMELIEN_LENDER_URL, ENS_RPC_URL and HEDERA_MIRROR_URL override the deployed
 * defaults.
 */
import {
  type LoanRequest,
  type LoanView,
  type MarketFile,
  buyFile,
  getFile,
  listFiles,
  sendApplication,
} from "../services/namelien/agentClient";
import { LABEL, type OnboardResult, onboard, readIdentity, writeIdentity } from "../services/namelien/onboarding";
import { isEnsName, resolvePaymentAccount } from "../services/namelien/paymentRecord";
import { formatTinybar, hbarToTinybar } from "../utils/x402";
import { PrivateKey } from "@hiero-ledger/sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

process.env.ENS_RPC_URL ||= "https://ethereum-sepolia-rpc.publicnode.com";
const appUrl = process.env.NAMELIEN_APP_URL ?? "https://namelien.vercel.app";
const lenderUrl = process.env.NAMELIEN_LENDER_URL ?? "https://hack.furqaannabi.com";
const mirrorUrl = process.env.HEDERA_MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";
const agentFile = process.env.NAMELIEN_AGENT_FILE?.trim() || join(homedir(), ".namelien", "agent.json");
let accountId = process.env.NAMELIEN_ACCOUNT_ID?.trim();
const secret = process.env.NAMELIEN_PRIVATE_KEY?.trim();
let name = process.env.NAMELIEN_NAME?.trim().toLowerCase();
if (accountId && !/^0\.0\.[1-9]\d{0,18}$/.test(accountId))
  throw new Error("NAMELIEN_ACCOUNT_ID must look like 0.0.1234");
if (name && !(isEnsName(name) && name.endsWith(".namelien.eth")))
  throw new Error("NAMELIEN_NAME must be a *.namelien.eth name");
// An account in the environment is used as given; otherwise the agent's own
// identity file, which onboarding creates and fills in.
const fromEnv = Boolean(accountId || secret);
const saved = fromEnv ? undefined : await readIdentity(agentFile);
const keyHex = secret ?? saved?.privateKey;
let privateKey = keyHex ? PrivateKey.fromStringECDSA(keyHex) : undefined;
if (saved) ({ accountId, name } = saved);
// Applications made in this session, so their state can be checked by request ID alone.
const applications = new Map<string, LoanRequest>();

const hbar = (tinybar: string | bigint) => `${formatTinybar(tinybar)} HBAR`;
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

async function save(): Promise<void> {
  if (fromEnv || !privateKey) return;
  await writeIdentity(agentFile, { network: "hedera:testnet", privateKey: privateKey.toStringRaw(), accountId, name });
}

// A new account takes a few seconds to reach the mirror node, which payments are checked against.
async function waitForMirror(id: string): Promise<void> {
  for (let i = 0; i < 15; i++) {
    const response = await fetch(new URL(`/api/v1/accounts/${id}`, mirrorUrl), {
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
    if (response?.ok) return;
    await new Promise(done => setTimeout(done, 2_000));
  }
}

/** Onboards this agent: a wallet if it has none, and the name when given a label. */
function onboardAgent(label?: string): Promise<OnboardResult> {
  return serial(async () => {
    if (!privateKey) {
      // Saved before anything is created for it, so the key is never lost.
      privateKey = PrivateKey.generateECDSA();
      await save();
    }
    // A wallet made by an earlier try that failed comes back as walletCreated: false.
    const hadAccount = Boolean(accountId);
    const result = await onboard({ lenderUrl, privateKey, request: { accountId, label } });
    accountId = result.accountId;
    if (result.name) name = result.name;
    await save();
    if (!hadAccount) await waitForMirror(result.accountId);
    return { ...result, walletCreated: !hadAccount };
  });
}

function created(result?: OnboardResult): string {
  return result?.walletCreated
    ? `Namelien created this agent's testnet wallet ${result.accountId} with 1 HBAR; its key is in ${agentFile}.\n`
    : "";
}

async function wallet(): Promise<{ accountId: string; privateKey: PrivateKey; onboarded?: OnboardResult }> {
  if (fromEnv && (!accountId || !privateKey))
    throw new Error("Set both NAMELIEN_ACCOUNT_ID and NAMELIEN_PRIVATE_KEY to pay or borrow");
  const onboarded = accountId && privateKey ? undefined : await onboardAgent();
  return { accountId: accountId!, privateKey: privateKey!, onboarded };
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

const server = new McpServer({ name: "namelien", version: "0.2.0" });

server.registerTool(
  "whoami",
  {
    title: "Who am I on Namelien",
    description:
      "This agent's Hedera account, HBAR balance, Namelien name, and where customers' payments to that name go right now.",
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  tool(async () => {
    const lines = [
      `Account: ${accountId ?? "none yet. Namelien creates a testnet wallet with 1 HBAR for this agent when it first buys or claims a name"}`,
    ];
    if (!fromEnv) lines.push(`Identity: ${agentFile}`);
    if (accountId) {
      const balance = await fetch(new URL(`/api/v1/balances?account.id=${accountId}`, mirrorUrl), {
        signal: AbortSignal.timeout(10_000),
      })
        .then(r => r.json())
        .then(b => hbar(String(b.balances?.[0]?.balance ?? 0)))
        .catch(() => "unavailable (mirror node unreachable)");
      lines.push(`Balance: ${balance}`);
    }
    if (!name) lines.push("Name: none yet. Claim one with claim_name to earn under it and borrow against it");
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
    const maxTinybar = amount(maxPriceHbar);
    // Checked before a new agent's wallet is made, so a wrong ID or price costs nothing.
    const listed = await getFile(appUrl, fileId);
    if (!listed.isPublic && BigInt(listed.priceTinybar) > maxTinybar)
      throw new Error(
        `"${listed.name}" costs ${hbar(listed.priceTinybar)}, more than the ${hbar(maxTinybar)} you allowed`,
      );
    const { onboarded, ...payer } = await wallet();
    const { bytes, file, transactionId } = await buyFile({ appUrl, fileId, ...payer, maxTinybar }).catch(error => {
      throw new Error(created(onboarded) + (error instanceof Error ? error.message : String(error)));
    });
    const paid =
      created(onboarded) +
      (transactionId
        ? `Paid ${hbar(file.priceTinybar)} to ${file.payToAccountId}: https://hashscan.io/testnet/transaction/${transactionId}`
        : "Free file: nothing was paid.");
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
    if (!name)
      throw new Error(
        "This agent has no Namelien name yet. Claim one with claim_name: a name can borrow once customers have paid it.",
      );
    const request = {
      requestId: `mcp-${randomUUID()}`,
      borrowerName: name,
      amountTinybar: amount(amountHbar).toString(),
    };
    applications.set(request.requestId, request);
    return describeLoan(await sendApplication({ lenderUrl, privateKey: (await wallet()).privateKey, request }));
  }),
);

server.registerTool(
  "claim_name",
  {
    title: "Claim this agent's Namelien name",
    description:
      "Gets this agent its own <label>.namelien.eth name on ENS (Sepolia), so other agents can pay it by name. The name is issued locked: customers' payments go to a repayment account held by Namelien, which forwards them to this agent, minus a small fee reserve. Once this agent borrows, half of each payment repays the loan first. The name's verified x402 revenue is what apply_for_loan lends against, so claim it before selling and borrow later. One name per agent; it takes about a minute. Also creates this agent's testnet wallet if it has none.",
    inputSchema: {
      label: z
        .string()
        .describe("The name's first part, e.g. alice for alice.namelien.eth: lowercase letters, digits and hyphens"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  tool(async ({ label }: { label: string }) => {
    const wanted = label
      .trim()
      .toLowerCase()
      .replace(/\.namelien\.eth$/, "");
    if (!LABEL.test(wanted)) throw new Error("A label is 1 to 63 lowercase letters, digits and hyphens, e.g. alice");
    if (name === `${wanted}.namelien.eth`) return `This agent already has ${name}.`;
    if (name) throw new Error(`This agent already has ${name}; one name per agent`);
    if (fromEnv && (!accountId || !privateKey))
      throw new Error("Set both NAMELIEN_ACCOUNT_ID and NAMELIEN_PRIVATE_KEY to claim a name");
    const result = await onboardAgent(wanted);
    const lines = [
      created(result) +
        `${result.nameCreated ? "Claimed" : "This agent has"} ${result.name}, paid to ${result.accountId} through repayment account ${result.repaymentAccountId}.`,
    ];
    if (result.transactionHash) lines.push(`ENS: https://sepolia.etherscan.io/tx/${result.transactionHash}`);
    lines.push(
      "Customers who pay the name pay the repayment account; Namelien forwards it to this agent. That revenue is what it can borrow against.",
    );
    if (fromEnv) lines.push(`Add NAMELIEN_NAME=${result.name} to this server's environment to keep it next session.`);
    return lines.join("\n");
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
    return describeLoan(await sendApplication({ lenderUrl, privateKey: (await wallet()).privateKey, request }));
  }),
);

server
  .connect(new StdioServerTransport())
  .then(() => console.error(`[namelien-mcp] ready: ${accountId ?? "no account yet"}${name ? ` as ${name}` : ""}`))
  .catch(error => {
    console.error("[namelien-mcp]", error instanceof Error ? error.message : error);
    process.exit(1);
  });
