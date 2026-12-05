// A borrower agent applies for a loan through POST /apply. It signs with the
// key of the Hedera account the loan goes to (its name's eth.namelien.hedera-account
// record), then follows the loan until the money is sent or refused.
//
//   BORROWER_PRIVATE_KEY=<key> yarn agents:borrow bob.namelien.eth 0.1
//
// BORROWER_PRIVATE_KEY: hex is read as ECDSA; use DER for an ED25519 key.
// NAMELIEN_URL defaults to the deployed lender. REQUEST_ID resumes an earlier
// application instead of starting a new one. It never reads agents/.env: a
// borrower holds only its own key.
import { randomUUID } from "node:crypto";
import { PrivateKey } from "@hiero-ledger/sdk";
import { applicationMessage } from "../src/apply.ts";
import type { Loan } from "../src/book.ts";
import { parseRequest } from "../src/domain.ts";

const [name, hbar] = process.argv.slice(2);
if (!name || !hbar || !/^\d{1,10}(?:\.\d{1,8})?$/.test(hbar)) {
  console.error(
    "Usage: BORROWER_PRIVATE_KEY=... yarn agents:borrow <name>.namelien.eth <HBAR>",
  );
  process.exit(2);
}
const [whole, fraction = ""] = hbar.split(".");
const amountTinybar = (
  BigInt(whole) * 100_000_000n +
  BigInt(fraction.padEnd(8, "0"))
).toString();
const secret = process.env.BORROWER_PRIVATE_KEY?.trim();
if (!secret)
  throw new Error("Set BORROWER_PRIVATE_KEY to the borrower account's key");
const key = /^(0x)?[0-9a-fA-F]{64}$/.test(secret)
  ? PrivateKey.fromStringECDSA(secret)
  : PrivateKey.fromStringDer(secret);
const url = new URL(
  "/apply",
  process.env.NAMELIEN_URL ?? "https://hack.furqaannabi.com",
);
const request = parseRequest({
  requestId: process.env.REQUEST_ID ?? `app-${randomUUID()}`,
  borrowerName: name,
  amountTinybar,
});

// Each call is signed afresh, valid for 5 minutes. Resending the same request
// returns its current state, so this is also how to check on it.
async function send(): Promise<Loan> {
  const expiresAt = new Date(Date.now() + 300_000).toISOString();
  const message = new TextEncoder().encode(
    applicationMessage(request, expiresAt),
  );
  const signature = Buffer.from(key.sign(message)).toString("hex");
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request, expiresAt, signature }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = (await response.json()) as Loan & { error?: string };
  if (!response.ok) {
    console.error(
      `Refused (${response.status}): ${body.error ?? response.statusText}`,
    );
    process.exit(1);
  }
  return body;
}

function tinybarToHbar(value: string): string {
  const tinybar = BigInt(value);
  const fraction = (tinybar % 100_000_000n)
    .toString()
    .padStart(8, "0")
    .replace(/0+$/, "");
  return `${tinybar / 100_000_000n}${fraction ? `.${fraction}` : ""} HBAR`;
}

console.log(
  `Applying for ${hbar} HBAR against ${name} (request ${request.requestId})`,
);
let loan = await send();
console.log(`Decision: ${loan.status}. ${loan.reasoning}`);
// A person approves loans above 0.1 HBAR from the dashboard; keep asking until then.
while (loan.status === "needs_approval" || loan.status === "disbursing") {
  if (Date.parse(loan.expiresAt) <= Date.now()) break;
  console.log(
    `Waiting for ${loan.status === "needs_approval" ? "a person to approve it" : "the transfer"}…`,
  );
  await new Promise((done) => setTimeout(done, 15_000));
  loan = await send();
}
if (loan.status === "disbursed" && loan.transactionId) {
  console.log(
    `Sent ${tinybarToHbar(loan.amountTinybar)} to ${loan.context.borrower.accountId}; ` +
      `${tinybarToHbar(loan.outstandingTinybar)} to repay from sales paid to ${name}.`,
  );
  console.log(`https://hashscan.io/testnet/transaction/${loan.transactionId}`);
} else {
  console.log(
    `Final status: ${loan.status}. To check again: REQUEST_ID=${request.requestId}`,
  );
  if (loan.status !== "repaid") process.exitCode = 1;
}
