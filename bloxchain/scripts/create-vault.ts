import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { BasicFactory, SecureOwnable, assertOwnedAccount, basicFactorySendGasLimit } from "@bloxchain/sdk";
import { connect, dataPath, env, mint, network, record, run, transactionLink } from "../src/context.ts";
import { nonzeroAddress } from "../src/policy.ts";
import type { Hex } from "viem";

await run(async () => {
  const { client, wallet, accounts, chain } = await connect();
  const factory = new BasicFactory(client, wallet("owner"), mint.factory, chain, basicFactorySendGasLimit(network));
  if ((await factory.implementation()).toLowerCase() !== mint.implementation.toLowerCase()) throw new Error("Factory implementation differs from the pinned official template");
  if (process.env.VAULT_ADDRESS?.trim()) {
    const address = await assertOwnedAccount(client, env("VAULT_ADDRESS"), accounts.owner.address);
    if (!await factory.isClone(address)) throw new Error("Vault was not minted by the official factory");
    console.log(`Existing vault: https://sepolia.basescan.org/address/${address}`);
    return;
  }
  let hash: Hex;
  if (existsSync(dataPath("create.json"))) {
    hash = JSON.parse(readFileSync(dataPath("create.json"), "utf8")).hash;
    console.log(`Recovering existing mint: ${transactionLink(hash)}`);
  } else {
    const code = await client.getCode({ address: accounts.owner.address });
    if (code && code !== "0x") throw new Error("Mint owner must be a plain EOA");
    const result = await factory.cloneBlox({ initialOwner: accounts.owner.address, broadcaster: accounts.broadcaster.address, recovery: nonzeroAddress(env("RECOVERY_ADDRESS")), timeLockPeriodSec: 86400n }, { from: accounts.owner.address });
    hash = result.hash;
    record("mint_submitted", { hash });
    writeFileSync(dataPath("create.json"), JSON.stringify({ hash }), { flag: "wx", mode: 0o600 });
    console.log(`Mint submitted: ${transactionLink(hash)}`);
  }
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error("Mint reverted; inspect create.json before another attempt");
  const vault = factory.cloneAddressFromReceipt(receipt);
  if (!vault) throw new Error("No vault clone in mint receipt");
  await assertOwnedAccount(client, vault, accounts.owner.address);
  if (!await factory.isClone(vault)) throw new Error("Clone lineage check failed");
  const ownable = new SecureOwnable(client, undefined, vault, chain, accounts.owner.address);
  if (!(await ownable.getBroadcasters()).some(a => a.toLowerCase() === accounts.broadcaster.address.toLowerCase()) ||
    (await ownable.getRecovery()).toLowerCase() !== env("RECOVERY_ADDRESS").toLowerCase() || await ownable.getTimeLockPeriodSec() !== 86400n) throw new Error("Clone initialization differs from configuration");
  record("mint_confirmed", { hash, vault });
  console.log(`VAULT_ADDRESS=${vault}\nVault: https://sepolia.basescan.org/address/${vault}\nMint: ${transactionLink(hash)}\nSet VAULT_ADDRESS in bloxchain/.env before provisioning.`);
});
