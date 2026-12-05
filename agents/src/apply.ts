// Public loan applications (POST /apply). An outside agent signs its request
// with the key of the Hedera account its loan would go to: the account in its
// name's eth.namelien.hedera-account record, which only Namelien can set. So
// only the account that receives the money and owes the debt can ask for it.
import { PublicKey } from "@hiero-ledger/sdk";
import {
  type LoanRequest,
  object,
  parseRequest,
  ServiceError,
  text,
} from "./domain.ts";

export const APPLICATION_POLICY = Object.freeze({
  // A signed application is valid for at most this long.
  maxValiditySeconds: 600,
  // One new application per name in this window: each decision costs an HCS
  // message and model calls, paid by the lender.
  cooldownSeconds: 120,
});

export type AccountKey = { type: "ECDSA_SECP256K1" | "ED25519"; key: string };

export type Application = {
  request: LoanRequest;
  expiresAt: string;
  signature: string;
};

// The exact text the borrower signs, as UTF-8. Every field is validated before
// use, so none can contain a newline.
export function applicationMessage(
  request: LoanRequest,
  expiresAt: string,
): string {
  return [
    "Namelien loan application v1",
    "network: hedera:testnet",
    `request: ${request.requestId}`,
    `name: ${request.borrowerName}`,
    `amount: ${request.amountTinybar} tinybar`,
    `expires: ${expiresAt}`,
  ].join("\n");
}

export function parseApplication(value: unknown, now: number): Application {
  const data = object(value);
  const request = parseRequest(data.request);
  const expiresAt = text(
    data.expiresAt,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/,
    "expiry",
  );
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires) || expires <= now)
    throw new ServiceError(400, "Application expired; sign it again");
  if (expires > now + APPLICATION_POLICY.maxValiditySeconds * 1000)
    throw new ServiceError(
      400,
      "An application may be valid for 10 minutes at most",
    );
  const signature = text(
    data.signature,
    /^(?:0x)?[0-9a-fA-F]{128}$/,
    "signature",
  )
    .replace(/^0x/, "")
    .toLowerCase();
  return { request, expiresAt, signature };
}

// The account's current key, as the mirror node reports it. Key lists and
// threshold keys can't sign alone, so they can't apply.
export function parseAccountKey(value: unknown): AccountKey {
  const key =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  if (
    (key._type === "ECDSA_SECP256K1" &&
      typeof key.key === "string" &&
      /^0[23][0-9a-f]{64}$/.test(key.key)) ||
    (key._type === "ED25519" &&
      typeof key.key === "string" &&
      /^[0-9a-f]{64}$/.test(key.key))
  )
    return { type: key._type, key: key.key };
  throw new ServiceError(
    403,
    "The borrower account must have a single ECDSA or ED25519 key",
  );
}

export function verifyApplication(
  application: Application,
  key: AccountKey,
): boolean {
  const publicKey =
    key.type === "ECDSA_SECP256K1"
      ? PublicKey.fromStringECDSA(key.key)
      : PublicKey.fromStringED25519(key.key);
  return publicKey.verify(
    new TextEncoder().encode(
      applicationMessage(application.request, application.expiresAt),
    ),
    Buffer.from(application.signature, "hex"),
  );
}
