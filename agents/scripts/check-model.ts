// Real model + public chain evidence, without signing or broadcasting a loan.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  account,
  creditLimit,
  parseBorrower,
  parseRequest,
  riskReasons,
  POLICY,
  type CreditContext,
} from "../src/domain.ts";
import { bookHolds, readHcsBook } from "../src/hcsbook.ts";
import { createAgents } from "../src/model.ts";
import { MirrorNode } from "../src/revenue.ts";

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const name = "bob.namelien.eth";
const request = parseRequest({
  requestId: `model-check-${Date.now()}`,
  borrowerName: name,
  amountTinybar: "5000000",
});
const url = new URL(env("NAMELIEN_ADAPTER_URL"));
if (
  url.protocol !== "https:" &&
  !(
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
)
  throw new Error("Adapter must use HTTPS or loopback HTTP");
url.pathname = `${url.pathname.replace(/\/$/, "")}/${name}`;
const response = await fetch(url, {
  headers: { Authorization: `Bearer ${env("NAMELIEN_ADAPTER_TOKEN")}` },
  signal: AbortSignal.timeout(90000),
  redirect: "error",
});
if (!response.ok)
  throw new Error(`Borrower adapter answered ${response.status}`);
const borrower = parseBorrower(await response.json(), name);
const lender = account(env("NAMELIEN_LENDER_ACCOUNT_ID"));
const mirror = new MirrorNode();
const book = await readHcsBook(mirror, env("NAMELIEN_HCS_TOPIC_ID"), lender);
if (!bookHolds(book)) throw new Error("HCS book verification failed");
if (
  book.loans.some(
    (loan) =>
      ["disbursing", "execution_unknown"].includes(loan.status) ||
      (["approved", "needs_approval"].includes(loan.status) &&
        Date.parse(loan.decidedAt) + POLICY.decisionTtlSeconds * 1000 >
          Date.now()),
  )
)
  throw new Error("Resolve pending HCS loans before this standalone check");
const debts = book.loans.filter((loan) => loan.status === "disbursed");
const context: CreditContext = {
  request,
  borrower,
  revenue: await mirror.revenue(borrower, lender),
  poolBalanceTinybar: await mirror.balance(lender),
  borrowerDebtTinybar: debts
    .filter(
      (loan) =>
        loan.accountId === borrower.accountId || loan.borrowerName === name,
    )
    .reduce((sum, loan) => sum + BigInt(loan.outstandingTinybar), 0n)
    .toString(),
  poolDebtTinybar: debts
    .reduce((sum, loan) => sum + BigInt(loan.outstandingTinybar), 0n)
    .toString(),
};
const reasons = riskReasons(context, request.amountTinybar, Date.now());
if (reasons.length) throw new Error(reasons.join("; "));
env("OPENAI_API_KEY");
const agents = createAgents();
try {
  const proposal = await agents.underwrite(context);
  const proposalReasons = proposal.approve
    ? riskReasons(context, proposal.amountTinybar, Date.now())
    : [];
  const review =
    proposal.approve && !proposalReasons.length
      ? await agents.review(context, proposal)
      : undefined;
  const record = {
    kind: "live-model-check-no-loan-broadcast",
    checkedAt: new Date().toISOString(),
    context,
    creditLimitTinybar: creditLimit(context).toString(),
    proposal,
    review,
    policyReasons: proposalReasons,
  };
  await mkdir(resolve("data"), { recursive: true, mode: 0o700 });
  const path = resolve(`data/${request.requestId}.json`);
  await writeFile(path, JSON.stringify(record, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  console.log(
    JSON.stringify(
      {
        evidence: path,
        creditLimitTinybar: record.creditLimitTinybar,
        proposal,
        review,
        policyReasons: proposalReasons,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      error: error instanceof Error ? error.name : "UnknownError",
      status: (error as { statusCode?: number }).statusCode,
      note: "No loan was signed or broadcast.",
    }),
  );
  process.exitCode = 1;
} finally {
  agents.close();
}
