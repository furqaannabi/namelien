// Runs the ENS keeper (src/keeper.ts): releases repaid borrowers' payment
// routes on a timer and serves POST /lock/<name> on 127.0.0.1 (default 4032).
// It signs with the namelien.eth owner key, so it runs beside the adapter and
// never inside Next.js.
//
// With NAMELIEN_ONBOARD_* set it also serves POST /onboard (src/onboard.ts):
// a new agent gets a Hedera testnet wallet and a locked <label>.namelien.eth.
import type { Address, Hex } from "viem";
import { hederaAccounts } from "../src/accounts.ts";
import { readBorrower } from "../src/borrower.ts";
import {
  HEDERA_COIN_TYPE,
  longZeroAddress,
  resolverAbi,
  setterCall,
  signer,
  TEXT_KEYS,
} from "../src/ensv2.ts";
import { issueName, nameOwner } from "../src/issue.ts";
import { createKeeper, type LoanBook, type NameView } from "../src/keeper.ts";
import { latestChange, logChunkSetting } from "../src/lockref.ts";
import { createOnboarding, fileStore } from "../src/onboard.ts";

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} in ens/.env`);
  return value;
}

const apiUrl = new URL(env("NAMELIEN_API_URL"));
if (apiUrl.protocol !== "https:" && !(apiUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname)))
  throw new Error("NAMELIEN_API_URL must use HTTPS or loopback HTTP");
const apiToken = env("NAMELIEN_API_TOKEN");
const intervalSeconds = Number(process.env.NAMELIEN_KEEPER_INTERVAL_SECONDS ?? "60");
if (!Number.isFinite(intervalSeconds) || intervalSeconds < 15) throw new Error("NAMELIEN_KEEPER_INTERVAL_SECONDS must be at least 15");
const ens = signer();
const { account, client, write } = ens;
const logChunk = logChunkSetting();
// Block timestamps never change, so each is read once.
const blockTimes = new Map<bigint, number>();

/** When the name's newest route or permission change was mined, in ms. */
async function lastChangeAt(resolver: Hex, head: bigint): Promise<number | undefined> {
  const change = await latestChange(client, resolver, head, logChunk);
  if (!change) return undefined;
  let at = blockTimes.get(change.blockNumber);
  if (at === undefined) {
    at = Number((await client.getBlock({ blockNumber: change.blockNumber })).timestamp) * 1000;
    blockTimes.set(change.blockNumber, at);
  }
  return at;
}

async function loans(): Promise<LoanBook> {
  const response = await fetch(new URL("/loans", apiUrl), {
    headers: { Authorization: `Bearer ${apiToken}` },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Underwriter answered ${response.status}`);
  const book = (await response.json()) as Partial<LoanBook>;
  return { loans: book.loans ?? [], events: book.events ?? [] };
}

async function readName(name: string): Promise<NameView | undefined> {
  const head = await client.getBlockNumber();
  const state = await readBorrower(client, name, head);
  if (!state) return undefined;
  if (state.namelien.toLowerCase() !== account.address.toLowerCase())
    throw new Error(`This key (${account.address}) is not the namelien.eth owner (${state.namelien})`);
  return {
    name,
    accountId: state.accountId,
    routeAccountId: state.repaymentAccountId,
    savedRepaymentAccountId: state.savedRepaymentAccountId,
    lastChangeAt: await lastChangeAt(state.resolver, head),
  };
}

async function setRoute(name: string, accountId: string, saveRepayment?: string) {
  const before = await readBorrower(client, name);
  if (!before) throw new Error(`${name} is not issued`);
  const calls: Hex[] = [setterCall("address", name, HEDERA_COIN_TYPE, longZeroAddress(accountId))];
  if (saveRepayment && before.savedRepaymentAccountId !== saveRepayment)
    calls.push(setterCall("text", name, TEXT_KEYS.repaymentAccount, saveRepayment));
  const receipt = await write(`route ${name} -> ${accountId}`, {
    address: before.resolver,
    abi: resolverAbi,
    functionName: "multicall",
    args: [calls],
  });
  // Read back at the confirmed block, straight from the name's resolver.
  const after = await readBorrower(client, name, receipt.blockNumber);
  if (after?.repaymentAccountId !== accountId) throw new Error(`Read-back mismatch for ${name}: ${after?.repaymentAccountId}`);
  return { transactionHash: receipt.transactionHash, blockNumber: receipt.blockNumber };
}

// Onboarding is optional: all three keys turn it on, none leaves it off.
const onboardVars = ["NAMELIEN_ONBOARD_ACCOUNT_ID", "NAMELIEN_ONBOARD_PRIVATE_KEY", "NAMELIEN_REPAYMENT_PUBLIC_KEY"];
const onboardSet = onboardVars.filter((name) => process.env[name]?.trim());
if (onboardSet.length > 0 && onboardSet.length < onboardVars.length)
  throw new Error(`Set all of ${onboardVars.join(", ")} to turn on onboarding, or none`);
const onboarding =
  onboardSet.length > 0
    ? createOnboarding({
        ...hederaAccounts({
          operatorId: env("NAMELIEN_ONBOARD_ACCOUNT_ID"),
          operatorKey: env("NAMELIEN_ONBOARD_PRIVATE_KEY"),
          repaymentPublicKey: env("NAMELIEN_REPAYMENT_PUBLIC_KEY"),
          mirrorUrl: process.env.HEDERA_MIRROR_URL?.trim() || undefined,
        }),
        nameOwner: (label) => nameOwner(ens, label),
        issueName: (request) => issueName(ens, { ...request, borrower: request.borrower as Address }),
        ...fileStore(process.env.NAMELIEN_ONBOARD_STATE_PATH?.trim() || new URL("../data/onboard.json", import.meta.url).pathname),
      })
    : undefined;

const keeper = createKeeper({
  loans,
  readName,
  setRoute,
  keeperToken: env("NAMELIEN_KEEPER_TOKEN"),
  onboard: onboarding?.onboard,
});

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const results = await keeper.sweep();
    for (const result of results) if (result.reason) console.log(`[namelien-keeper] ${result.name}: ${result.reason}`);
  } catch (error) {
    // Fail closed: without the loan book, nothing is released.
    console.error(`[namelien-keeper] sweep skipped: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  } finally {
    running = false;
  }
}

const port = Number(process.env.NAMELIEN_KEEPER_PORT ?? "4032");
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("Invalid NAMELIEN_KEEPER_PORT");
keeper.server.listen(port, "127.0.0.1", () => {
  console.log(`[namelien-keeper] http://127.0.0.1:${port}/lock/<name>.namelien.eth · releasing every ${intervalSeconds} s`);
  console.log(`[namelien-keeper] onboarding ${onboarding ? `on: POST http://127.0.0.1:${port}/onboard` : "off (no NAMELIEN_ONBOARD_* in ens/.env)"}`);
  void tick();
});
const timer = setInterval(() => void tick(), intervalSeconds * 1000);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    clearInterval(timer);
    keeper.server.close();
  });
