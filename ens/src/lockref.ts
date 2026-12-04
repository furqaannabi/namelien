// The lock reference names the newest confirmed transaction that changed a
// borrower's payment route or its permissions. The underwriter compares it
// between decision and disbursement, so endpoint edits are ignored: a borrower
// updating its URL must not void an approved loan.
import { parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { HEDERA_COIN_TYPE, PAYMENT_PREFERENCE_KEY } from "./ensv2.ts";

// No Namelien resolver exists before namelien.eth's subregistry (Sepolia block 12,267,939).
export const SCAN_START_BLOCK = 12_267_900n;
// Blocks per eth_getLogs call. Some providers' free tiers allow only 10.
export const DEFAULT_LOG_CHUNK = 5_000n;
// Copied from the verified PermissionedResolver ABI (src/abi-PermissionedResolver.ts).
const events = parseAbi([
  "event AddressUpdated(uint256 indexed recordId, uint256 coinType, bytes addressBytes)",
  "event DataUpdated(uint256 indexed recordId, string indexed keyHash, string key, bytes value)",
  "event EACRolesChanged(uint256 indexed resource, address indexed account, uint256 oldRoleBitmap, uint256 newRoleBitmap)",
  "event Upgraded(address indexed implementation)",
]);

type Change = { blockNumber: bigint; logIndex: number; transactionHash: Hex };
const cache = new Map<Address, { scannedTo: bigint; latest?: Change }>();

function relevant(eventName: string | undefined, args: Record<string, unknown>): boolean {
  if (eventName === "AddressUpdated") return args.coinType === HEDERA_COIN_TYPE;
  if (eventName === "DataUpdated") return args.key === PAYMENT_PREFERENCE_KEY;
  return eventName === "EACRolesChanged" || eventName === "Upgraded";
}

export async function lockReference(
  client: PublicClient,
  resolver: Address,
  toBlock: bigint,
  chunk: bigint = DEFAULT_LOG_CHUNK,
): Promise<string | undefined> {
  if (chunk < 1n) throw new Error("Log chunk must be at least 1 block");
  const key = resolver.toLowerCase() as Address;
  let entry = cache.get(key);
  // A reorg or a different RPC may report an older head; rescan from scratch.
  if (!entry || entry.scannedTo > toBlock) entry = { scannedTo: SCAN_START_BLOCK - 1n };
  for (let from = entry.scannedTo + 1n; from <= toBlock; from += chunk) {
    const to = from + chunk - 1n < toBlock ? from + chunk - 1n : toBlock;
    const logs = await client.getLogs({ address: resolver, events, fromBlock: from, toBlock: to, strict: true });
    for (const log of logs) {
      if (!relevant(log.eventName, log.args as Record<string, unknown>)) continue;
      const change = { blockNumber: log.blockNumber, logIndex: log.logIndex, transactionHash: log.transactionHash };
      const latest = entry.latest;
      if (!latest || change.blockNumber > latest.blockNumber || (change.blockNumber === latest.blockNumber && change.logIndex > latest.logIndex))
        entry.latest = change;
    }
    entry.scannedTo = to;
  }
  cache.set(key, entry);
  return entry.latest && `sepolia:${entry.latest.transactionHash}`;
}
