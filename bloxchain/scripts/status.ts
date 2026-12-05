import { formatEther } from "viem";
import { connect, env, mint, run } from "../src/context.ts";
import { nonzeroAddress } from "../src/policy.ts";

await run(async () => {
  const { client, accounts } = await connect();
  console.log("Base Sepolia (84532)");
  for (const [name, address] of Object.entries(mint)) {
    if (!await client.getCode({ address })) throw new Error(`Official ${name} has no bytecode`);
    console.log(`${name}: ${address}`);
  }
  const addresses = [...Object.entries(accounts).map(([role, account]) => [role, account.address] as const), ["Bob (demo address)", nonzeroAddress(env("BOB_ADDRESS"))] as const];
  if (process.env.VAULT_ADDRESS?.trim()) addresses.push(["vault", nonzeroAddress(env("VAULT_ADDRESS"))]);
  console.log((await Promise.all(addresses.map(async ([role, address]) => `${role}: ${address} — ${formatEther(await client.getBalance({ address }))} ETH`))).join("\n"));
});
