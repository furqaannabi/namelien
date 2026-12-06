// Hedera testnet accounts for onboarding (src/onboard.ts), created and paid
// for by a dedicated onboarding account, never the lender.
//
//   wallet:     the agent's own key, aliased to its EVM address, with starter HBAR
//   repayment:  the sweeper's key, so the sweeper (agents/) collects from it
//               like every other repayment account, with no new key
import {
  AccountCreateTransaction,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  PublicKey,
} from "@hiero-ledger/sdk";
import { MIRROR_URL } from "./settlements.ts";

export function hederaAccounts(options: {
  operatorId: string;
  operatorKey: string; // ECDSA, hex
  repaymentPublicKey: string; // the sweeper's NAMELIEN_REPAYMENT_PRIVATE_KEY, public half
  mirrorUrl?: string;
}) {
  const client = Client.forTestnet()
    .setOperator(AccountId.fromString(options.operatorId), PrivateKey.fromStringECDSA(options.operatorKey))
    .setMaxAttempts(3)
    .setRequestTimeout(15_000);
  const repaymentKey = PublicKey.fromStringECDSA(options.repaymentPublicKey);
  const mirror = new URL(options.mirrorUrl ?? MIRROR_URL);

  async function create(transaction: AccountCreateTransaction): Promise<string> {
    const response = await transaction.execute(client);
    const receipt = await response.getReceipt(client);
    if (!receipt.accountId) throw new Error(`No account in the receipt of ${response.transactionId}`);
    return receipt.accountId.toString();
  }

  return {
    verify(publicKey: string, message: Uint8Array, signature: Uint8Array): boolean {
      try {
        return PublicKey.fromStringECDSA(publicKey).verify(message, signature);
      } catch {
        return false;
      }
    },

    evmAddress(publicKey: string): string {
      return `0x${PublicKey.fromStringECDSA(publicKey).toEvmAddress()}`;
    },

    async accountKey(accountId: string): Promise<string | undefined> {
      const response = await fetch(new URL(`/api/v1/accounts/${accountId}`, mirror), {
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      if (response.status === 404) return undefined;
      if (!response.ok) throw new Error(`Mirror node answered ${response.status} for ${accountId}`);
      const key = ((await response.json()) as { key?: { _type?: string; key?: string } }).key;
      return key?._type === "ECDSA_SECP256K1" && /^0[23][0-9a-f]{64}$/.test(key.key ?? "") ? key.key : undefined;
    },

    createWallet(publicKey: string, initialTinybar: bigint): Promise<string> {
      return create(
        new AccountCreateTransaction()
          .setECDSAKeyWithAlias(PublicKey.fromStringECDSA(publicKey))
          .setInitialBalance(Hbar.fromTinybars(initialTinybar.toString()))
          .setAccountMemo("namelien agent"),
      );
    },

    createRepaymentAccount(): Promise<string> {
      return create(
        new AccountCreateTransaction()
          .setKeyWithoutAlias(repaymentKey)
          .setInitialBalance(new Hbar(0))
          .setAccountMemo("namelien repayment"),
      );
    },
  };
}
