import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createApi } from "../src/http.ts";
import { fixture } from "./helpers.ts";

const apiToken = "a".repeat(32),
  approvalToken = "b".repeat(32);

test("HTTP API authenticates access and separates approval authority", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const server = createApi(f.service, apiToken, approvalToken);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = {
    Authorization: `Bearer ${apiToken}`,
    "Content-Type": "application/json",
  };
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/loans`)).status, 401);
  assert.equal(
    (await fetch(`${base}/loans`, { headers: { Origin: "https://evil.test" } }))
      .status,
    401,
  );
  const response = await fetch(`${base}/loans`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...f.request, amountTinybar: "20000000" }),
  });
  assert.equal(response.status, 200);
  const loan = await response.json();
  assert.equal(loan.status, "needs_approval");
  const approval = {
    method: "POST",
    headers,
    body: JSON.stringify({ decisionHash: loan.decisionHash }),
  };
  assert.equal(
    (await fetch(`${base}/loans/${loan.id}/approve`, approval)).status,
    401,
  );
  assert.equal(f.state.sent.length, 0);
  const result = await fetch(`${base}/loans/${loan.id}/approve`, {
    ...approval,
    headers: { ...headers, Authorization: `Bearer ${approvalToken}` },
  });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).status, "disbursed");
  assert.equal(
    (await fetch(`${base}/loans`, { headers })).headers.get("cache-control"),
    "no-store",
  );
});

test("HTTP rejects malformed, oversized and non-JSON requests before lending", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const server = createApi(f.service, apiToken, approvalToken);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/loans`;
  for (const [body, type, status] of [
    ["{", "application/json", 400],
    ["{}", "text/plain", 415],
    ["x".repeat(17000), "application/json", 413],
  ] as const) {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": type },
      body,
    });
    assert.equal(response.status, status);
  }
  assert.equal(f.state.sent.length, 0);
  assert.throws(() => createApi(f.service, apiToken, apiToken), /different/);
});
