import { assertOwnedAccount } from "@bloxchain/sdk";
import { connect, run, vaultAddress } from "../src/context.ts";
import { provision } from "../src/provision.ts";

await run(async () => {
  const flags = process.argv.slice(2);
  if (flags.some(f => !["--dry-run", "--apply"].includes(f)) || (flags.includes("--apply") && flags.includes("--dry-run"))) throw new Error("Use --dry-run (default) or --apply");
  const ctx = await connect();
  const vault = await assertOwnedAccount(ctx.client, vaultAddress(), ctx.accounts.owner.address);
  await provision(ctx, vault, flags.includes("--apply"));
});
