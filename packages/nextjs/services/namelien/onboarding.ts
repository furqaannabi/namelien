/**
 * Agent self-onboarding through the keeper's POST /onboard (ens/src/onboard.ts).
 * A request signed with the agent's own key gets it a funded testnet wallet, a
 * locked <label>.namelien.eth, or both. The agent's identity (key, account,
 * name) is kept in a local file, so it stays the same agent across sessions.
 */
import { PrivateKey } from "@hiero-ledger/sdk";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type OnboardRequest = { accountId?: string; label?: string };

export type OnboardResult = {
  accountId: string;
  evmAddress: string;
  walletCreated: boolean;
  nameCreated: boolean;
  name?: string;
  repaymentAccountId?: string;
  transactionHash?: string;
};

export type AgentIdentity = {
  network: "hedera:testnet";
  privateKey: string; // ECDSA, 64 hex
  accountId?: string;
  name?: string;
};

const ACCOUNT = /^0\.0\.[1-9]\d{0,18}$/;
export const LABEL = /^[a-z0-9-]{1,63}$/;

// The exact text the keeper verifies (ens/src/onboard.ts). Keep the two identical.
export function onboardMessage(publicKey: string, request: OnboardRequest, expiresAt: string): string {
  return [
    "Namelien onboarding v1",
    "network: hedera:testnet",
    `key: ${publicKey}`,
    `account: ${request.accountId ?? "new"}`,
    `name: ${request.label ?? "none"}`,
    `expires: ${expiresAt}`,
  ].join("\n");
}

/**
 * Signs and sends an onboarding request. The keeper keeps each step it finishes
 * by key, so a request is sent again when it failed with 502, timed out at the
 * proxy (504) while the keeper carried on, or got no answer.
 */
export async function onboard(options: {
  lenderUrl: string;
  privateKey: PrivateKey;
  request: OnboardRequest;
  now?: () => number;
  fetcher?: typeof fetch;
  pause?: (ms: number) => Promise<void>;
  attempts?: number;
}): Promise<OnboardResult> {
  const { privateKey, request } = options;
  const attempts = options.attempts ?? 3;
  const pause = options.pause ?? (ms => new Promise<void>(done => setTimeout(done, ms)));
  const publicKey = privateKey.publicKey.toStringRaw();
  for (let attempt = 1; ; attempt++) {
    const expiresAt = new Date((options.now ?? Date.now)() + 300_000).toISOString();
    const message = new TextEncoder().encode(onboardMessage(publicKey, request, expiresAt));
    const signature = Buffer.from(privateKey.sign(message)).toString("hex");
    let failure: string;
    try {
      // Naming waits behind the keeper's other work and takes about a minute.
      const response = await (options.fetcher ?? fetch)(new URL("/onboard", options.lenderUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicKey, ...request, expiresAt, signature }),
        signal: AbortSignal.timeout(180_000),
      });
      const body = (await response.json().catch(() => ({}))) as OnboardResult & { error?: string };
      if (response.ok) return body;
      failure = `Onboarding failed (${response.status}): ${body.error ?? response.statusText}`;
      if (response.status !== 502 && response.status !== 504) throw new Error(failure);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Onboarding failed")) throw error;
      failure = `Could not reach Namelien onboarding: ${error instanceof Error ? error.message : error}`;
    }
    if (attempt >= attempts) throw new Error(failure);
    await pause(attempt * 5_000);
  }
}

/** The saved identity, or undefined when there is none yet. */
export async function readIdentity(path: string): Promise<AgentIdentity | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const saved = JSON.parse(raw) as Partial<AgentIdentity>;
  const valid =
    saved.network === "hedera:testnet" &&
    typeof saved.privateKey === "string" &&
    /^[0-9a-f]{64}$/.test(saved.privateKey) &&
    (saved.accountId === undefined || ACCOUNT.test(saved.accountId)) &&
    (saved.name === undefined || /^[a-z0-9-]{1,63}\.namelien\.eth$/.test(saved.name));
  if (!valid) throw new Error(`${path} is not a Namelien agent identity`);
  return saved as AgentIdentity;
}

/** Replaces the identity file whole, readable by this user only. */
export async function writeIdentity(path: string, identity: AgentIdentity): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(identity, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}
