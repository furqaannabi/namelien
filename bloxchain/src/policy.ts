import {
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  TxAction,
  TxStatus,
  type TxRecord,
} from "@bloxchain/sdk";
import { getAddress, keccak256, parseEther, toBytes, zeroAddress, type Address, type Hex } from "viem";

export const LOAN_AGENT = keccak256(toBytes("LOAN_AGENT"));
export const RISK_APPROVER = keccak256(toBytes("RISK_APPROVER"));
export const NATIVE_OPERATION = keccak256(toBytes("NATIVE_TRANSFER"));

export function nonzeroAddress(value: string): Address {
  const address = getAddress(value);
  if (address === zeroAddress) throw new Error("Address must not be zero");
  return address;
}

export function loanAmount(value: string): bigint {
  if (!/^(0|[1-9]\d*)(\.\d{1,18})?$/.test(value)) throw new Error("Use a decimal ETH amount with at most 18 places");
  const amount = parseEther(value);
  if (amount <= 0n || amount > parseEther("0.001")) throw new Error("Demo requests must be above zero and at most 0.001 ETH");
  return amount;
}

export type Grant = { role: Hex; selector: Hex; bitmap: number; handlers: Hex[] };

export function desiredGrants(): Grant[] {
  return [
    [LOAN_AGENT, GC.EXECUTE_WITH_PAYMENT_SELECTOR, TxAction.EXECUTE_TIME_DELAY_REQUEST],
    [RISK_APPROVER, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, TxAction.SIGN_META_APPROVE],
    [EngineBlox.BROADCASTER_ROLE, GC.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR, TxAction.EXECUTE_META_APPROVE],
  ].flatMap(([role, handler, action]) => [
    { role: role as Hex, selector: handler as Hex, bitmap: 1 << Number(action), handlers: [handler as Hex] },
    { role: role as Hex, selector: EngineBlox.NATIVE_TRANSFER_SELECTOR, bitmap: 1 << Number(action), handlers: [handler as Hex] },
  ]);
}

export function assertReviewable(record: TxRecord, borrower: Address, agent: Address): void {
  if (record.status !== TxStatus.PENDING) throw new Error("Only a pending request may be approved; inspect the existing transaction before retrying");
  const p = record.params;
  const payment = record.payment;
  if (
    p.requester.toLowerCase() !== agent.toLowerCase() ||
    p.target.toLowerCase() !== borrower.toLowerCase() ||
    p.executionSelector !== EngineBlox.NATIVE_TRANSFER_SELECTOR ||
    p.executionParams !== "0x" || p.value !== 0n || p.operationType !== NATIVE_OPERATION ||
    payment.recipient.toLowerCase() !== borrower.toLowerCase() ||
    payment.nativeTokenAmount <= 0n || payment.nativeTokenAmount > parseEther("0.001") ||
    payment.erc20TokenAddress !== zeroAddress || payment.erc20TokenAmount !== 0n
  ) throw new Error("Risk reviewer refused: request differs from the registered borrower demo payout");
}
