import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import {
  assertNetworkIsOfficial, getOfficialBasicMint, resolveOfficialNetwork,
  explainError, type OfficialAddressesFile,
} from "@bloxchain/sdk";
import { createPublicClient, createWalletClient, http, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { nonzeroAddress } from "./policy.ts";

export const packageRoot = new URL("../", import.meta.url);
const official = JSON.parse(readFileSync(new URL(import.meta.resolve("@bloxchain/contracts/official-deployed-addresses.json")), "utf8")) as OfficialAddressesFile;
export const network = resolveOfficialNetwork(official, baseSepolia.id);
assertNetworkIsOfficial(network);
export const mint = getOfficialBasicMint(network);

export function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}; see bloxchain/.env.example`);
  return value;
}

export function actors() {
  const key = (name: string) => {
    const raw = env(name);
    if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`Invalid ${name}`);
    return privateKeyToAccount(raw as Hex);
  };
  const accounts = { owner: key("OWNER_PRIVATE_KEY"), broadcaster: key("BROADCASTER_PRIVATE_KEY"), agent: key("AGENT_PRIVATE_KEY"), risk: key("RISK_PRIVATE_KEY") };
  const addresses = [...Object.values(accounts).map(a => a.address), nonzeroAddress(env("RECOVERY_ADDRESS")), nonzeroAddress(env("BOB_ADDRESS")), nonzeroAddress(env("STRANGER_ADDRESS"))];
  if (new Set(addresses.map(a => a.toLowerCase())).size !== addresses.length) throw new Error("Owner, recovery, broadcaster, agent, reviewer, Bob and stranger must be distinct");
  return accounts;
}

export async function connect() {
  const accounts = actors();
  const transport = http(process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org", { timeout: 20_000, retryCount: 0 });
  const client = createPublicClient({ chain: baseSepolia, transport }) as PublicClient;
  if (await client.getChainId() !== baseSepolia.id) throw new Error("Refusing a network other than Base Sepolia (84532)");
  const wallet = (actor: keyof typeof accounts) => createWalletClient({ account: accounts[actor], chain: baseSepolia, transport });
  return { client, accounts, wallet, chain: baseSepolia };
}

export function vaultAddress() { return nonzeroAddress(env("VAULT_ADDRESS")); }
export function isLocalSimulation() { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org").hostname); }
export function dataPath(file: string) { return new URL(`data/${isLocalSimulation() ? "local/" : ""}${file}`, packageRoot); }
export function record(event: string, details: Record<string, unknown>): void {
  mkdirSync(new URL("./", dataPath("transactions.jsonl")), { recursive: true, mode: 0o700 });
  appendFileSync(dataPath("transactions.jsonl"), JSON.stringify({ at: new Date().toISOString(), chainId: baseSepolia.id, environment: isLocalSimulation() ? "local-simulation" : "testnet", event, ...details }, (_, v) => typeof v === "bigint" ? v.toString() : v) + "\n", { mode: 0o600 });
}
export function transactionLink(hash: Hex) { return `https://sepolia.basescan.org/tx/${hash}`; }
export async function run(main: () => Promise<void>): Promise<void> {
  try {
    if (isLocalSimulation()) console.log("LOCAL SIMULATION: explorer links are not live chain evidence.");
    await main();
  } catch (error) {
    const why = explainError(error);
    // RPC errors may include credential-bearing URLs; keep terminal output safe to record.
    console.error(why.errorName, why.message.replace(/https?:\/\/[^\s)]+/g, "[RPC URL]").replace(/0x[0-9a-fA-F]{64}/g, "[32-byte value]"));
    process.exitCode = 1;
  }
}
