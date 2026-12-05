import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineBlox, GUARD_CONTROLLER_FUNCTION_SELECTORS as GC, TxAction, TxStatus, type TxRecord } from "@bloxchain/sdk";
import { parseEther, zeroAddress } from "viem";
import { assertReviewable, desiredGrants, LOAN_AGENT, RISK_APPROVER, loanAmount, nonzeroAddress, NATIVE_OPERATION } from "../src/policy.ts";

const bob = "0x1111111111111111111111111111111111111111";
const agent = "0x2222222222222222222222222222222222222222";
const record: TxRecord = {
  txId: 1n, releaseTime: 999n, status: TxStatus.PENDING, message: "0x", resultHash: "0x",
  params: { requester: agent, target: bob, value: 0n, gasLimit: 100000n, operationType: NATIVE_OPERATION, executionSelector: EngineBlox.NATIVE_TRANSFER_SELECTOR, executionParams: "0x" },
  payment: { recipient: bob, nativeTokenAmount: parseEther("0.001"), erc20TokenAddress: zeroAddress, erc20TokenAmount: 0n },
};

test("ETH input rejects rounding, zero, excessive demo amounts and invalid recipients", () => {
  assert.equal(loanAmount("0.001"), 1000000000000000n);
  for (const input of ["0", "-1", "1e-3", "0.0010000000000000001", "0.002"]) assert.throws(() => loanAmount(input));
  assert.throws(() => nonzeroAddress(zeroAddress));
  assert.throws(() => nonzeroAddress("0.0.123"));
});

test("requester, reviewer and broadcaster each get only their required action on handler and execution selector", () => {
  const grants = desiredGrants();
  assert.equal(grants.length, 6);
  for (const [role, handler, action] of [[LOAN_AGENT, GC.EXECUTE_WITH_PAYMENT_SELECTOR, TxAction.EXECUTE_TIME_DELAY_REQUEST], [RISK_APPROVER, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, TxAction.SIGN_META_APPROVE], [EngineBlox.BROADCASTER_ROLE, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, TxAction.EXECUTE_META_APPROVE]] as const) {
    const own = grants.filter(g => g.role === role);
    assert.deepEqual(own.map(g => g.selector), [handler, EngineBlox.NATIVE_TRANSFER_SELECTOR]);
    for (const grant of own) { assert.equal(grant.bitmap, 1 << action); assert.deepEqual(grant.handlers, [handler]); }
  }
});

test("risk approval binds the pending request to its requester, recipient, amount and call", () => {
  assert.doesNotThrow(() => assertReviewable(record, bob, agent));
  const changes: Partial<TxRecord>[] = [{ status: TxStatus.COMPLETED }, { params: { ...record.params, requester: bob } }, { params: { ...record.params, value: 1n } }, { params: { ...record.params, executionParams: "0x1234" } }, { payment: { ...record.payment, recipient: agent } }, { payment: { ...record.payment, nativeTokenAmount: parseEther("0.002") } }, { payment: { ...record.payment, erc20TokenAmount: 1n } }];
  for (const change of changes) {
    assert.throws(() => assertReviewable({ ...record, ...change }, bob, agent));
  }
});
