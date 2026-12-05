// SPDX-License-Identifier: MPL-2.0
// Adapted from https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/scripts/sanity-sdk/provision-account.ts
import {
  GuardController, RuntimeRBAC, MetaTransactionSigner, TxAction, metaTxDeadlineFor,
  EngineBlox, GAS_ENVELOPE, getOfficialAddress, GuardConfigActionType, RoleConfigActionType,
  guardConfigBatchExecutionParams, roleConfigBatchExecutionParams,
  encodeAddTargetToWhitelist, encodeCreateRole, encodeAddWallet, encodeAddFunctionToRole, encodeRemoveFunctionFromRole,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC, GUARD_CONTROLLER_OPERATION_TYPES as GO,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RC, RUNTIME_RBAC_OPERATION_TYPES as RO,
  waitForTransactionAndAssertInner, type RoleConfigAction, type GuardConfigAction,
} from "@bloxchain/sdk";
import { type Hex } from "viem";
import { connect, env, network, record, transactionLink } from "./context.ts";
import { desiredGrants, LOAN_AGENT, RISK_APPROVER, nonzeroAddress } from "./policy.ts";

export async function provision(ctx: Awaited<ReturnType<typeof connect>>, vault: `0x${string}`, apply: boolean) {
  const { client, chain, accounts, wallet } = ctx;
  const guard = new GuardController(client, wallet("broadcaster"), vault, chain);
  const rbac = new RuntimeRBAC(client, wallet("broadcaster"), vault, chain);
  const guardDefinitions = getOfficialAddress(network, "GuardControllerDefinitions");
  const roleDefinitions = getOfficialAddress(network, "RuntimeRBACDefinitions");
  const bob = nonzeroAddress(env("BOB_ADDRESS"));

  async function plan() {
    const targets = await guard.getFunctionWhitelistTargets(EngineBlox.ATTACHED_PAYMENT_RECIPIENT_SELECTOR);
    if (targets.some(t => t.toLowerCase() !== bob.toLowerCase())) throw new Error("Unexpected borrower allowlist entry; refusing to widen this demo vault");
    const guards: GuardConfigAction[] = targets.length ? [] : [{
      actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
      data: encodeAddTargetToWhitelist(client, guardDefinitions, EngineBlox.ATTACHED_PAYMENT_RECIPIENT_SELECTOR, bob),
    }];
    const roles: RoleConfigAction[] = [];
    const supported = await rbac.getSupportedRoles();
    for (const [name, hash, actor] of [["LOAN_AGENT", LOAN_AGENT, accounts.agent], ["RISK_APPROVER", RISK_APPROVER, accounts.risk]] as const) {
      if (!supported.includes(hash)) roles.push({ actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(client, roleDefinitions, name, 1n) });
      else {
        const members = await rbac.getAuthorizedWallets(hash);
        if (members.some(a => a.toLowerCase() !== actor.address.toLowerCase())) throw new Error(`Unexpected member of ${name}`);
      }
      if (!supported.includes(hash) || !await rbac.hasRole(hash, actor.address)) roles.push({ actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(client, roleDefinitions, hash, actor.address) });
      const actorRoles = await rbac.getWalletRoles(actor.address);
      if (actorRoles.some(r => r !== hash)) throw new Error(`${name} wallet has an unrelated role`);
      if (supported.includes(hash)) {
        for (const permission of await rbac.getActiveRolePermissions(hash)) {
          const expected = desiredGrants().find(g => g.role === hash && g.selector === permission.functionSelector);
          if (!expected || (Number(permission.grantedActionsBitmap) & ~expected.bitmap) !== 0 || permission.handlerForSelectors.some((h: Hex) => !expected.handlers.includes(h))) throw new Error(`${name} has broader permissions than this demo requires`);
        }
      }
    }
    for (const grant of desiredGrants()) {
      const permissions = supported.includes(grant.role) ? await rbac.getActiveRolePermissions(grant.role) : [];
      const existing = permissions.find(p => p.functionSelector.toLowerCase() === grant.selector.toLowerCase());
      const bitmap = existing ? Number(existing.grantedActionsBitmap) : 0;
      const handlers: Hex[] = existing?.handlerForSelectors ?? [];
      if ((bitmap & grant.bitmap) === grant.bitmap && grant.handlers.every(h => handlers.includes(h))) continue;
      if (existing) roles.push({ actionType: RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE, data: encodeRemoveFunctionFromRole(client, roleDefinitions, grant.role, grant.selector) });
      // Preserve the broadcaster's built-in grants while adding the required action.
      roles.push({ actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(client, roleDefinitions, grant.role, {
        functionSelector: grant.selector, grantedActionsBitmap: bitmap | grant.bitmap,
        handlerForSelectors: [...new Set([...handlers, ...grant.handlers])],
      }) });
    }
    return { guards, roles };
  }

  async function batch(kind: "guard" | "role", executionParams: Hex) {
    const isGuard = kind === "guard";
    const gas = isGuard ? GAS_ENVELOPE.guardConfigBatch : GAS_ENVELOPE.roleConfigBatch;
    const signer = new MetaTransactionSigner(client, wallet("owner"), vault, chain);
    const params = await guard.createMetaTxParams(vault, isGuard ? GC.GUARD_CONFIG_BATCH_META_SELECTOR : RC.ROLE_CONFIG_BATCH_META_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, await metaTxDeadlineFor(client, 3600), 0n, accounts.owner.address);
    const unsigned = await signer.createUnsignedMetaTransactionForNew({
      requester: accounts.owner.address, target: vault, value: 0n, gasLimit: gas,
      operationType: isGuard ? GO.CONTROLLER_CONFIG_BATCH : RO.ROLE_CONFIG_BATCH,
      executionSelector: isGuard ? GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR : RC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
      executionParams,
    }, params);
    const signed = await signer.signMetaTransactionWithWallet(unsigned);
    const options = { from: accounts.broadcaster.address, gas };
    const result = isGuard ? await guard.guardConfigBatchRequestAndApprove(signed, options) : await rbac.roleConfigBatchRequestAndApprove(signed, options);
    record(`${kind}_submitted`, { vault, hash: result.hash });
    console.log(`${kind} batch: ${transactionLink(result.hash)}`);
    await waitForTransactionAndAssertInner(client, result.hash, { address: vault, timeout: 120_000 });
    record(`${kind}_confirmed`, { vault, hash: result.hash });
  }

  const actions = await plan();
  console.log(JSON.stringify({ vault, borrower: bob, guardActions: actions.guards.length, roleActions: actions.roles.length, requiredGrants: desiredGrants(), apply }, null, 2));
  if (!apply) return actions;
  if (actions.guards.length) await batch("guard", guardConfigBatchExecutionParams(client, guardDefinitions, actions.guards));
  if (actions.roles.length) await batch("role", roleConfigBatchExecutionParams(client, roleDefinitions, actions.roles));
  const remaining = await plan();
  if (remaining.guards.length || remaining.roles.length) throw new Error("Provisioning read-back differs from the required policy");
  console.log("Allowlist, role membership and all six required grants confirmed.");
  return remaining;
}
