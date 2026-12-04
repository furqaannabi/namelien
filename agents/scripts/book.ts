// Rebuild the loan book from the HCS decision topic and check it against the
// transfers on the mirror node, without the underwriting service:
//   yarn agents:book [--json]
// Exits 1 if any check fails, so it can gate a demo or a CI job.
import { bookHolds, readHcsBook, type HcsBook } from "../src/hcsbook.ts";
import { MirrorNode } from "../src/revenue.ts";

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} (agents/.env)`);
  return value;
}

function hbar(tinybar: bigint | string): string {
  const value = BigInt(tinybar);
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const fraction = (abs % 100_000_000n)
    .toString()
    .padStart(8, "0")
    .replace(/0+$/, "");
  return `${sign}${abs / 100_000_000n}${fraction ? `.${fraction}` : ""} HBAR`;
}

const mark = (verified: boolean | undefined) =>
  verified === undefined
    ? ""
    : verified
      ? "matches the mirror"
      : "NOT FOUND on the mirror";

function print(book: HcsBook): void {
  console.log(
    `Loan book on HCS topic ${book.topicId}  https://hashscan.io/testnet/topic/${book.topicId}`,
  );
  console.log(
    `Written only by lender ${book.lenderAccountId}: ${book.writtenByLender ? "yes" : "NO"}`,
  );
  console.log(
    `${book.events} events, ${book.unreadable} unreadable, ${book.orphans} without a decision\n`,
  );
  let lent = 0n;
  let repaid = 0n;
  let outstanding = 0n;
  for (const loan of book.loans) {
    console.log(
      `${loan.borrowerName}  loan ${loan.id}  ${loan.status}  (decided ${loan.decidedAt})`,
    );
    if (!loan.disbursement) continue;
    console.log(
      `  principal ${hbar(loan.amountTinybar)}, fee ${hbar(loan.feeTinybar)}, outstanding ${hbar(loan.outstandingTinybar)}`,
    );
    console.log(
      `  disbursed  ${loan.disbursement.transactionId}  ${mark(loan.disbursement.verified)}`,
    );
    for (const repayment of loan.repayments)
      console.log(
        `  repaid     ${hbar(repayment.amountTinybar)} in ${repayment.transactionId}  ${mark(repayment.verified)}`,
      );
    lent += BigInt(loan.amountTinybar);
    outstanding += BigInt(loan.outstandingTinybar);
    for (const repayment of loan.repayments)
      repaid += BigInt(repayment.amountTinybar);
  }
  const funded = book.loans.filter((loan) => loan.disbursement).length;
  console.log(
    `\n${book.loans.length} decisions, ${funded} funded: lent ${hbar(lent)}, repaid ${hbar(repaid)}, outstanding ${hbar(outstanding)}`,
  );
  console.log(
    bookHolds(book) ? "Every check passed." : "Some checks FAILED (see above).",
  );
}

const mirror = new MirrorNode(process.env.NAMELIEN_MIRROR_URL || undefined);
const book = await readHcsBook(
  mirror,
  env("NAMELIEN_HCS_TOPIC_ID"),
  env("NAMELIEN_LENDER_ACCOUNT_ID"),
);
if (process.argv.includes("--json")) console.log(JSON.stringify(book, null, 2));
else print(book);
process.exitCode = bookHolds(book) ? 0 : 1;
