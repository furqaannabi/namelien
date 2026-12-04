import {
  AccountBalanceQuery,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  TopicMessageSubmitTransaction,
  TransactionId,
  TransferTransaction,
} from "@hiero-ledger/sdk";
import { createHash } from "node:crypto";
import { account, ServiceError } from "./domain.ts";
import { type AuditEvent, type Loan } from "./book.ts";

export function sdkTransactionId(id: string): string {
  return id.replace(/^(0\.0\.\d+)-(\d+)-(\d{9})$/, "$1@$2.$3");
}

export function loanTransfer(
  loan: Loan,
  id: string,
  lenderAccountId: string,
): TransferTransaction {
  return new TransferTransaction()
    .setTransactionId(TransactionId.fromString(sdkTransactionId(id)))
    .setRegenerateTransactionId(false)
    .setMaxTransactionFee(Hbar.fromTinybars("10000000"))
    .setTransactionMemo(
      `namelien:${createHash("sha256").update(loan.id).digest("hex").slice(0, 32)}`,
    )
    .addHbarTransfer(
      account(lenderAccountId),
      Hbar.fromTinybars(`-${loan.amountTinybar}`),
    )
    .addHbarTransfer(
      account(loan.context.borrower.accountId),
      Hbar.fromTinybars(loan.amountTinybar),
    );
}

export function createExecutor(
  accountId: string,
  privateKey: string,
  topicId: string,
  submitKey?: string,
) {
  const lender = AccountId.fromString(account(accountId));
  const client = Client.forTestnet()
    .setOperator(lender, PrivateKey.fromStringECDSA(privateKey))
    .setDefaultRegenerateTransactionId(false)
    .setMaxAttempts(3)
    .setRequestTimeout(15000);
  const topic = account(topicId);
  const hcsKey = submitKey ? PrivateKey.fromStringECDSA(submitKey) : undefined;
  return {
    balance: async () =>
      (
        await new AccountBalanceQuery().setAccountId(lender).execute(client)
      ).hbars
        .toTinybars()
        .toString(),
    prepareTransactionId: () => TransactionId.generate(lender).toString(),
    transfer: async (loan: Loan, id: string) => {
      const response = await loanTransfer(loan, id, accountId).execute(client);
      await response.getReceipt(client);
    },
    audit: async (event: AuditEvent) => {
      const message = JSON.stringify({ v: 1, ...event });
      if (Buffer.byteLength(message) > 4096)
        throw new ServiceError(500, "Audit event exceeds HCS message budget");
      let tx = new TopicMessageSubmitTransaction()
        .setTopicId(topic)
        .setMessage(message)
        .setMaxChunks(4)
        .setMaxTransactionFee(Hbar.fromTinybars("10000000"));
      if (hcsKey) tx = await tx.freezeWith(client).sign(hcsKey);
      const response = await tx.execute(client);
      const receipt = await response.getReceipt(client);
      return {
        transactionId: response.transactionId.toString(),
        sequenceNumber: receipt.topicSequenceNumber!.toString(),
      };
    },
    close: () => client.close(),
  };
}
