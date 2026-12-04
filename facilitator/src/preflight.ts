import {
  type HederaPreflightParams,
  type HederaPreflightResult,
  isHbarAsset,
  isValidHederaEntityId,
} from "@x402/hedera";

/**
 * Pre-settlement checks (scheme_exact_hedera §6), read from the mirror node.
 *
 * The package's `createHederaPreflightTransfer` asks consensus nodes with
 * `AccountBalanceQuery` and `AccountInfoQuery`. Testnet nodes now answer those
 * with BUSY (newer SDKs refuse to send them at all), so every payment failed
 * verify with `invalid_exact_hedera_payload_preflight_failed`. This makes the
 * same checks against the mirror node instead.
 *
 * It only fails fast. The mirror lags consensus by a few seconds, and a payer
 * that is short still fails on chain at settlement.
 */

const MIRRORS: Record<string, string> = {
  "hedera:testnet": "https://testnet.mirrornode.hedera.com",
  "hedera:mainnet": "https://mainnet-public.mirrornode.hedera.com",
};

function amountOf(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  throw new Error("Mirror node returned an invalid balance");
}

export function createMirrorPreflightTransfer(mirrorUrl?: string, fetcher: typeof fetch = fetch) {
  return async ({ payer, payTo, asset, amount, network }: HederaPreflightParams): Promise<HederaPreflightResult> => {
    const base = mirrorUrl ?? MIRRORS[network];
    if (!base) throw new Error(`No mirror node configured for ${network}`);
    for (const id of [payer, payTo, ...(isHbarAsset(asset) ? [] : [asset])])
      if (!isValidHederaEntityId(id)) throw new Error(`Invalid entity id: ${id}`);
    const required = BigInt(amount);

    // undefined when the mirror has no such account (or relationship).
    async function get<T>(path: string): Promise<T | undefined> {
      const response = await fetcher(new URL(path, base), { signal: AbortSignal.timeout(10_000), redirect: "error" });
      if (response.status === 404) return undefined;
      if (!response.ok) throw new Error(`Mirror node unavailable (${response.status})`);
      return (await response.json()) as T;
    }

    if (isHbarAsset(asset)) {
      const account = await get<{ balance?: { balance?: unknown } }>(`/api/v1/accounts/${payer}?transactions=false`);
      const held = account ? amountOf(account.balance?.balance) : 0n;
      if (held < required)
        return { ok: false, reason: "insufficient_balance", message: `payer has ${held} tinybars, needs ${required}` };
      return { ok: true };
    }

    type Relationships = { tokens?: { balance?: unknown }[] };
    const payerToken = (await get<Relationships>(`/api/v1/accounts/${payer}/tokens?token.id=${asset}`))?.tokens?.[0];
    const held = payerToken ? amountOf(payerToken.balance) : 0n;
    if (held < required)
      return {
        ok: false,
        reason: "insufficient_balance",
        message: `payer holds ${held} of ${asset}, needs ${required}`,
      };

    const payToTokens = await get<Relationships>(`/api/v1/accounts/${payTo}/tokens?token.id=${asset}`);
    if (payToTokens?.tokens?.length) return { ok: true };
    const info = await get<{ max_automatic_token_associations?: unknown }>(
      `/api/v1/accounts/${payTo}?transactions=false`,
    );
    const maxAuto = Number(info?.max_automatic_token_associations ?? 0);
    // Used auto-association slots aren't counted: a payee with none left fails at settlement instead.
    if (maxAuto === -1 || maxAuto > 0) return { ok: true };
    return {
      ok: false,
      reason: "pay_to_not_associated",
      message: `payTo ${payTo} is not associated with ${asset} and has no auto-association slots`,
    };
  };
}
