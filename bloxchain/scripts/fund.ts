import { parseEther } from "viem";
import { assertOwnedAccount } from "@bloxchain/sdk";
import { connect, record, run, transactionLink, vaultAddress } from "../src/context.ts";

await run(async () => {
  const { client, wallet, accounts } = await connect();
  const vault = await assertOwnedAccount(client, vaultAddress(), accounts.owner.address);
  for (const [label, address, desired] of [["broadcaster", accounts.broadcaster.address, "0.01"], ["agent", accounts.agent.address, "0.01"], ["vault", vault, "0.005"]] as const) {
    const balance = await client.getBalance({ address });
    const target = parseEther(desired);
    if (balance >= target) { console.log(`${label}: already funded`); continue; }
    const hash = await wallet("owner").sendTransaction({ to: address, value: target - balance });
    record("funding_submitted", { label, address, amountWei: target - balance, hash });
    console.log(`${label}: ${transactionLink(hash)}`);
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`${label} funding reverted`);
    record("funding_confirmed", { label, hash });
  }
});
