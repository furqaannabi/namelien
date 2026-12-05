import { GuardController, EngineBlox, TxStatus, txIdFromReceipt, explainError, waitForTransactionAndAssertInner } from "@bloxchain/sdk";
import { encodeFunctionData, zeroAddress } from "viem";
import { basicAccountAbi } from "@bloxchain/sdk/abi";
import { connect, record, run, transactionLink, vaultAddress } from "../src/context.ts";
import { loanAmount, nonzeroAddress, NATIVE_OPERATION } from "../src/policy.ts";

await run(async () => {
  const [recipientArg, amountArg, flag, ...extra] = process.argv.slice(2);
  if (!recipientArg || !amountArg || (flag && flag !== "--expect-revert") || extra.length) throw new Error("Usage: npm run request -- <address> <ETH> [--expect-revert]");
  const recipient = nonzeroAddress(recipientArg);
  const amount = loanAmount(amountArg);
  const { client, accounts, wallet, chain } = await connect();
  const vault = vaultAddress();
  const guard = new GuardController(client, wallet("agent"), vault, chain);
  // Zero-value native execution, with the allowlisted payout carried as an attached payment.
  const args = [recipient, 0n, EngineBlox.NATIVE_TRANSFER_SELECTOR, "0x", 100_000n, NATIVE_OPERATION, { recipient, nativeTokenAmount: amount, erc20TokenAddress: zeroAddress, erc20TokenAmount: 0n }] as const;
  if (flag === "--expect-revert") {
    try {
      await client.simulateContract({ address: vault, abi: basicAccountAbi, functionName: "executeWithPayment", args, account: accounts.agent });
    } catch (error) {
      const why = explainError(error);
      if (why.errorName !== "TargetNotWhitelisted") throw error;
      console.log(`Preflight rejected: ${why.errorName}`);
      // Both explicit gas and skipped SDK simulation are needed to mine the rejected call.
      const result = await guard.executeWithPayment(...args, { from: accounts.agent.address, gas: 300_000n, simulationMode: "skip" });
      record("rejection_submitted", { vault, recipient, amountWei: amount, hash: result.hash });
      console.log(`Rejected transaction: ${transactionLink(result.hash)}`);
      const receipt = await client.waitForTransactionReceipt({ hash: result.hash, timeout: 120_000 });
      if (receipt.status !== "reverted") throw new Error("Expected an outer revert; the policy demonstration did not match");
      // Replay the same call at its block; a status alone does not name the revert.
      try {
        await client.call({ to: vault, account: accounts.agent.address, gas: 300_000n, data: encodeFunctionData({ abi: basicAccountAbi, functionName: "executeWithPayment", args }), blockNumber: receipt.blockNumber });
      } catch (replayError) {
        const replay = explainError(replayError);
        if (replay.errorName !== "TargetNotWhitelisted") throw replayError;
        record("rejection_confirmed", { vault, recipient, hash: result.hash, reason: replay.errorName, blockNumber: receipt.blockNumber });
        console.log("Mined revert confirmed: TargetNotWhitelisted");
        return;
      }
      throw new Error("Replay did not reproduce TargetNotWhitelisted");
    }
    throw new Error("Call would succeed; refusing to send an expected rejection");
  }
  const result = await guard.executeWithPayment(...args, { from: accounts.agent.address });
  record("request_submitted", { vault, recipient, amountWei: amount, hash: result.hash });
  console.log(`Request: ${transactionLink(result.hash)}`);
  const receipt = await waitForTransactionAndAssertInner(client, result.hash, { address: vault, timeout: 120_000 });
  const txId = txIdFromReceipt(receipt, { address: vault });
  if (txId === null || txId === undefined) throw new Error("No request ID in receipt");
  if ((await guard.getTransaction(txId)).status !== TxStatus.PENDING) throw new Error("Request is not pending");
  record("request_confirmed", { vault, recipient, hash: result.hash, txId });
  console.log(`txId=${txId}\nPending: risk reviewer must sign before payout.`);
});
