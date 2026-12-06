// Agent onboarding (the keeper's POST /onboard): gives an agent what it is
// missing, with nobody from Namelien involved.
//
//   wallet: a Hedera testnet account for the agent's key, with starter HBAR,
//           when the agent has no account yet
//   name:   <label>.namelien.eth for that account, issued locked (customers
//           pay a new repayment account), when the agent asks for one
//
// The agent signs the request with its own key, so only the holder of a key
// can get a wallet or a name for it. Each step is saved before the next, so a
// request that fails halfway resumes on retry instead of creating twice, and
// asking again after success returns what the agent already has.
//
// Everything here is pure or injected, so it is tested without a chain.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { label as checkLabel } from "./ensv2.ts";

export const ONBOARD_POLICY = Object.freeze({
  // A signed request is valid for at most this long.
  maxValiditySeconds: 600,
  // New wallets and names per UTC day, across all agents: each costs testnet
  // HBAR and Sepolia gas paid by Namelien.
  walletsPerDay: 20,
  namesPerDay: 20,
  // Testnet HBAR a new wallet starts with: enough to buy and pay fees.
  starterTinybar: 100_000_000n,
});

// Labels an agent may not take.
const RESERVED = new Set(["namelien", "admin", "root", "www", "api", "app", "lender", "repayment", "support", "team"]);

export type OnboardRequest = {
  publicKey: string; // the agent's ECDSA public key, compressed hex
  accountId?: string; // the agent's account, if it has one
  label?: string; // the name it wants, if any
  expiresAt: string;
  signature: string;
};

export type AgentRecord = {
  accountId?: string;
  walletCreated?: boolean; // the wallet was created here
  label?: string;
  repaymentAccountId?: string;
  name?: string;
  transactionHash?: string;
};

export type OnboardState = {
  agents: Record<string, AgentRecord>; // by public key
  days: Record<string, { wallets: number; names: number }>; // by UTC date
};

export type OnboardResult = {
  accountId: string;
  evmAddress: string;
  walletCreated: boolean;
  name?: string;
  repaymentAccountId?: string;
  nameCreated: boolean;
  transactionHash?: string;
};

export type OnboardDeps = {
  /** Checks an ECDSA signature by `publicKey` over `message`. */
  verify(publicKey: string, message: Uint8Array, signature: Uint8Array): boolean;
  /** The account's single ECDSA key (compressed hex) from the mirror node, or undefined. */
  accountKey(accountId: string): Promise<string | undefined>;
  /** The EVM address of an ECDSA public key: the name's owner. */
  evmAddress(publicKey: string): string;
  /** Creates an account for the agent's key, aliased to its EVM address. */
  createWallet(publicKey: string, initialTinybar: bigint): Promise<string>;
  /** Creates a repayment account under the sweeper's key. */
  createRepaymentAccount(): Promise<string>;
  /** Who owns <label>.namelien.eth (EVM address), or undefined if it is free. */
  nameOwner(label: string): Promise<string | undefined>;
  issueName(request: {
    label: string;
    borrower: string;
    hederaAccount: string;
    repaymentAccount: string;
  }): Promise<{ name: string; transactionHash: string }>;
  load(): Promise<OnboardState>;
  save(state: OnboardState): Promise<void>;
  now?: () => number;
};

export class OnboardError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The exact text the agent signs, as UTF-8. Every field is validated first, so none holds a newline. */
export function onboardMessage(request: Omit<OnboardRequest, "signature">): string {
  return [
    "Namelien onboarding v1",
    "network: hedera:testnet",
    `key: ${request.publicKey}`,
    `account: ${request.accountId ?? "new"}`,
    `name: ${request.label ?? "none"}`,
    `expires: ${request.expiresAt}`,
  ].join("\n");
}

export function parseOnboardRequest(value: unknown, now: number): OnboardRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OnboardError(400, "Send a JSON object");
  const data = value as Record<string, unknown>;
  const field = (key: string, pattern: RegExp, what: string, optional = false): string | undefined => {
    const raw = data[key];
    if (raw === undefined || raw === null || raw === "") {
      if (optional) return undefined;
      throw new OnboardError(400, `Missing ${what}`);
    }
    if (typeof raw !== "string" || !pattern.test(raw)) throw new OnboardError(400, `Invalid ${what}`);
    return raw;
  };
  const publicKey = field("publicKey", /^(?:0x)?0[23][0-9a-fA-F]{64}$/, "publicKey (a compressed ECDSA key)")!
    .replace(/^0x/, "")
    .toLowerCase();
  const accountId = field("accountId", /^0\.0\.[1-9]\d{0,18}$/, "accountId (like 0.0.1234)", true);
  const rawLabel = field("label", /^[a-z0-9-]{1,63}$/, "label (lowercase letters, digits and hyphens)", true);
  let label: string | undefined;
  if (rawLabel !== undefined) {
    try {
      label = checkLabel(rawLabel);
    } catch (error) {
      throw new OnboardError(400, error instanceof Error ? error.message : "Invalid label");
    }
    if (RESERVED.has(label)) throw new OnboardError(400, `${label} is reserved`);
  }
  const expiresAt = field("expiresAt", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/, "expiresAt")!;
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires) || expires <= now) throw new OnboardError(400, "Request expired; sign it again");
  if (expires > now + ONBOARD_POLICY.maxValiditySeconds * 1000)
    throw new OnboardError(400, "A request may be valid for 10 minutes at most");
  const signature = field("signature", /^(?:0x)?[0-9a-fA-F]{128}$/, "signature")!.replace(/^0x/, "").toLowerCase();
  return { publicKey, accountId, label, expiresAt, signature };
}

export function createOnboarding(deps: OnboardDeps) {
  const now = deps.now ?? Date.now;

  async function onboard(body: unknown): Promise<OnboardResult> {
    const request = parseOnboardRequest(body, now());
    const message = new TextEncoder().encode(onboardMessage(request));
    if (!deps.verify(request.publicKey, message, Buffer.from(request.signature, "hex")))
      throw new OnboardError(401, "The signature does not match the key");

    const state = await deps.load();
    const record: AgentRecord = { ...state.agents[request.publicKey] };

    // An existing account counts only if this key is its key. One already on
    // record for this key needs no check (the mirror node may not have a
    // wallet created seconds ago yet).
    if (request.accountId && request.accountId !== record.accountId) {
      const key = await deps.accountKey(request.accountId);
      if (key?.toLowerCase() !== request.publicKey)
        throw new OnboardError(403, "The account's key is not this key; it must be a single ECDSA key");
    }
    const persist = async () => {
      state.agents[request.publicKey] = { ...record };
      await deps.save(state);
    };
    const today = new Date(now()).toISOString().slice(0, 10);
    const counts = (state.days[today] ??= { wallets: 0, names: 0 });

    // 1. Wallet.
    let walletCreated = false;
    if (request.accountId) {
      if (record.accountId && record.accountId !== request.accountId)
        throw new OnboardError(409, `This key already onboarded with account ${record.accountId}`);
      record.accountId = request.accountId;
    } else if (!record.accountId) {
      if (counts.wallets >= ONBOARD_POLICY.walletsPerDay)
        throw new OnboardError(429, "No more new wallets today; try again tomorrow");
      record.accountId = await deps.createWallet(request.publicKey, ONBOARD_POLICY.starterTinybar);
      record.walletCreated = true;
      counts.wallets += 1;
      walletCreated = true;
      await persist();
    }
    const accountId = record.accountId;
    const evmAddress = deps.evmAddress(request.publicKey).toLowerCase();

    // 2. Name, when asked for.
    let nameCreated = false;
    if (request.label) {
      if (record.name && record.label !== request.label)
        throw new OnboardError(409, `This agent already has ${record.name}`);
      const other = Object.entries(state.agents).find(
        ([key, agent]) => key !== request.publicKey && agent.accountId === accountId && agent.name,
      );
      if (other) throw new OnboardError(409, `Account ${accountId} already has ${other[1].name}`);

      if (!record.name) {
        const owner = (await deps.nameOwner(request.label))?.toLowerCase();
        if (owner && owner !== evmAddress) throw new OnboardError(409, `${request.label}.namelien.eth is taken`);
        if (!owner && counts.names >= ONBOARD_POLICY.namesPerDay)
          throw new OnboardError(429, "No more new names today; try again tomorrow");
        record.label = request.label;
        if (!record.repaymentAccountId) {
          record.repaymentAccountId = await deps.createRepaymentAccount();
          await persist();
        }
        if (owner) {
          // Issued on an earlier try that failed before it was saved.
          record.name = `${request.label}.namelien.eth`;
        } else {
          const issued = await deps.issueName({
            label: request.label,
            borrower: evmAddress,
            hederaAccount: accountId,
            repaymentAccount: record.repaymentAccountId,
          });
          record.name = issued.name;
          record.transactionHash = issued.transactionHash;
          counts.names += 1;
          nameCreated = true;
        }
        await persist();
      }
    }

    // An existing account given for the first time is remembered too.
    if (!walletCreated && !nameCreated) await persist();
    return {
      accountId,
      evmAddress,
      walletCreated,
      nameCreated,
      ...(record.name && {
        name: record.name,
        repaymentAccountId: record.repaymentAccountId,
        transactionHash: record.transactionHash,
      }),
    };
  }

  return { onboard };
}

/** Keeps onboarding state in a JSON file, replaced whole on each save. */
export function fileStore(path: string): Pick<OnboardDeps, "load" | "save"> {
  return {
    async load() {
      try {
        const state = JSON.parse(await readFile(path, "utf8")) as Partial<OnboardState>;
        return { agents: state.agents ?? {}, days: state.days ?? {} };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { agents: {}, days: {} };
        throw error;
      }
    },
    async save(state) {
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.tmp`;
      await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      await rename(temporary, path);
    },
  };
}
