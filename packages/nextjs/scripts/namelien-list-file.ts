/**
 * List a private file for sale from the command line: the scripted
 * counterpart of /files/upload, for a seller agent (such as the demo borrower)
 * that signs with its own key instead of HashPack.
 *
 * 1. Ask the app for a presigned PUT and upload the bytes to the private bucket.
 * 2. Register the file on FileRegistry with a native ContractExecuteTransaction.
 *
 * Usage:
 *   SELLER_ACCOUNT_ID=0.0.xxxx SELLER_PRIVATE_KEY=0x... FILE=./report.md \
 *   PRICE_HBAR=0.1 PAY_TO=bob.namelien.eth \
 *   [APP_URL=http://localhost:3000] [NAME=report.md] [MIME_TYPE=text/markdown] \
 *   yarn namelien:list-file
 *
 * PAY_TO may be a Hedera account id or a Namelien name; a name makes buyers pay
 * whatever account the name's payment record points at.
 */
import { FILE_REGISTRY_ABI, getFileRegistryHederaContractId } from "../contracts/fileRegistryAbi";
import { HEDERA_ACCOUNT_RE, isEnsName } from "../services/namelien/paymentRecord";
import { formatTinybar, hbarToTinybar } from "../utils/x402";
import { Client, ContractExecuteTransaction, ContractId, PrivateKey } from "@hiero-ledger/sdk";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { type Hex, encodeFunctionData } from "viem";

/** Past registrations used about 290-310k gas; Hedera bills at least 80% of the limit. */
const REGISTER_GAS = 400_000;
const HEDERA_TESTNET_CHAIN_ID = 296;

const MIME_TYPES: Record<string, string> = {
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".csv": "text/csv",
  ".pdf": "application/pdf",
};

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

async function main() {
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const sellerId = requireEnv("SELLER_ACCOUNT_ID");
  const sellerKey = PrivateKey.fromStringECDSA(requireEnv("SELLER_PRIVATE_KEY"));
  const path = requireEnv("FILE");
  const payTo = requireEnv("PAY_TO");
  const price = hbarToTinybar(requireEnv("PRICE_HBAR"));
  const name = process.env.NAME ?? basename(path);
  const mimeType = process.env.MIME_TYPE ?? MIME_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";

  if (!HEDERA_ACCOUNT_RE.test(payTo) && !isEnsName(payTo))
    throw new Error(`PAY_TO is not an account id or name: ${payTo}`);
  if (price <= 0n) throw new Error("PRICE_HBAR must be positive for a private file");
  const contractId =
    process.env.FILE_REGISTRY_HEDERA_CONTRACT_ID ?? getFileRegistryHederaContractId(HEDERA_TESTNET_CHAIN_ID);
  if (!contractId) throw new Error("FileRegistry is not deployed on Hedera testnet");

  const bytes = await readFile(path);
  const contentHash = `0x${createHash("sha256").update(bytes).digest("hex")}` as Hex;

  console.log(`[list-file] Uploading ${name} (${bytes.length} bytes) to the private bucket…`);
  const prepared = await fetch(`${appUrl}/api/files/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType }),
  });
  if (!prepared.ok) throw new Error(`Upload preparation failed (${prepared.status}): ${await prepared.text()}`);
  const { objectKey, uploadUrl, contentType } = (await prepared.json()) as {
    objectKey: string;
    uploadUrl: string;
    contentType: string;
  };
  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`Upload to storage failed (${put.status}): ${await put.text()}`);

  console.log(`[list-file] Registering on FileRegistry ${contractId}: ${formatTinybar(price)} HBAR to ${payTo}…`);
  const calldata = encodeFunctionData({
    abi: FILE_REGISTRY_ABI,
    functionName: "registerFile",
    args: [objectKey, payTo, price, false, contentHash, name, mimeType],
  });
  const client = Client.forTestnet().setOperator(sellerId, sellerKey);
  try {
    const response = await new ContractExecuteTransaction()
      .setContractId(ContractId.fromString(contractId))
      .setGas(REGISTER_GAS)
      .setFunctionParameters(Buffer.from(calldata.slice(2), "hex"))
      .execute(client);
    const record = await response.getRecord(client);
    const result = record.contractFunctionResult;
    if (!result) throw new Error(`No contract result for ${response.transactionId}`);
    const fileId = `0x${Buffer.from(result.getBytes32(0)).toString("hex")}`;
    console.log(`[list-file] Registered · tx ${response.transactionId} · gas used ${result.gasUsed}`);
    console.log(`[list-file] fileId   ${fileId}`);
    console.log(`[list-file] page     ${appUrl}/files/${fileId}`);
    console.log(`[list-file] download ${appUrl}/api/files/${fileId}/download`);
  } finally {
    client.close();
  }
}

main().catch(error => {
  console.error("[list-file]", error instanceof Error ? error.message : error);
  process.exit(1);
});
