import assert from "node:assert/strict";
import { test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { Client } from "@hiero-ledger/sdk";
import { createAgents, evidenceTools } from "../src/model.ts";
import { fixture } from "./helpers.ts";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};
function modelFor(output: unknown) {
  return new MockLanguageModelV4({
    doGenerate: [
      {
        content: [
          {
            type: "tool-call",
            toolCallId: "evidence-1",
            toolName: "get_credit_evidence",
            input: "{}",
          },
        ],
        finishReason: { unified: "tool-calls", raw: undefined },
        usage,
        warnings: [],
      },
      {
        content: [{ type: "text", text: JSON.stringify(output) }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      },
    ],
  });
}

test("Agent Kit exposes only read-only credit evidence with no signing authority", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const loan = await f.service.submit(f.request);
  const client = Client.forTestnet();
  t.after(() => client.close());
  const tools = evidenceTools(client, loan.context);
  assert.deepEqual(Object.keys(tools), ["get_credit_evidence"]);
  assert.equal(tools.get_credit_evidence.toolType, "query");
  assert.equal(client.operatorAccountId, null);
});

test("underwriting and independent risk review consume tool evidence and validate structured output", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const loan = await f.service.submit(f.request);
  const proposal = {
    approve: true,
    amountTinybar: "10000000",
    reasoning: "Customer revenue supports the requested principal.",
  };
  const model = modelFor(proposal);
  const agents = createAgents(model);
  t.after(agents.close);
  const {
    usage: actualUsage,
    modelId,
    ...actualProposal
  } = await agents.underwrite(loan.context);
  assert.deepEqual(actualProposal, proposal);
  assert.equal(actualUsage.inputTokens, 20);
  assert.equal(actualUsage.outputTokens, 20);
  assert.equal(typeof modelId, "string");
  assert.equal(model.doGenerateCalls.length, 2);
  assert.match(JSON.stringify(model.doGenerateCalls[1].prompt), /40000000/);
  const riskModel = modelFor({
    veto: true,
    reasoning: "Revenue concentration warrants caution.",
  });
  const riskAgents = createAgents(riskModel);
  t.after(riskAgents.close);
  assert.equal((await riskAgents.review(loan.context, proposal)).veto, true);
  assert.match(
    JSON.stringify(riskModel.doGenerateCalls[1].prompt),
    /Customer revenue supports/,
  );
});

test("invalid model output fails closed", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const loan = await f.service.submit(f.request);
  const agents = createAgents(
    modelFor({
      approve: true,
      amountTinybar: "1.5",
      reasoning: "Unsafe amount",
    }),
  );
  t.after(agents.close);
  await assert.rejects(agents.underwrite(loan.context));
});
