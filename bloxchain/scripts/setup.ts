import { writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { packageRoot } from "../src/context.ts";

const keys = Object.fromEntries(["OWNER", "BROADCASTER", "AGENT", "RISK", "RECOVERY", "BOB"].map(role => [role, generatePrivateKey()]));
const address = (role: string) => privateKeyToAccount(keys[role]).address;
const stranger = privateKeyToAccount(generatePrivateKey()).address;
const lines = ["BASE_SEPOLIA_RPC_URL=https://sepolia.base.org", ...Object.entries(keys).map(([role, key]) => `${role}_PRIVATE_KEY=${key}`), `RECOVERY_ADDRESS=${address("RECOVERY")}`, `BOB_ADDRESS=${address("BOB")}`, `STRANGER_ADDRESS=${stranger}`, "VAULT_ADDRESS="];
// Exclusive creation prevents accidental replacement of wallets that already hold funds.
writeFileSync(new URL(".env", packageRoot), lines.join("\n") + "\n", { flag: "wx", mode: 0o600 });
console.log("Saved throwaway testnet wallets to bloxchain/.env (mode 0600). Never share this file.");
for (const role of Object.keys(keys)) console.log(`${role}: ${address(role)}`);
console.log(`STRANGER: ${stranger}\nFund OWNER with ~0.05 Base Sepolia ETH; funding and transactions require a separate go-ahead.`);
