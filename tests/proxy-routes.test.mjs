import test from "node:test";
import assert from "node:assert/strict";
import { allowedMethods, forwardedQuery } from "../lib/proxy-routes.ts";

test("agent-run and study endpoints are allowed with the right methods", () => {
  assert.deepEqual(allowedMethods("agent-runs"), ["POST"]);
  assert.deepEqual(allowedMethods("studies"), ["POST"]);
  for (const path of ["agent-runs/abc-123", "agent-runs/abc-123/events", "agent-runs/abc-123/agents", "studies/abc-123", "experiments/abc-123"])
    assert.deepEqual(allowedMethods(path), ["GET"], path);
});

test("unknown or crafted paths are rejected", () => {
  for (const path of ["agent-runs/abc/other", "agent-runs/../projects", "studies/abc/events", "projects", "agent-runs/a%2Fb"])
    assert.deepEqual(allowedMethods(path), [], path);
});

test("only paging parameters are forwarded, and only where they apply", () => {
  const search = new URLSearchParams("offset=50&limit=50&agent_id=P-001&evil=1");
  assert.equal(forwardedQuery("agent-runs/x/events", search), "?offset=50&limit=50&agent_id=P-001");
  assert.equal(forwardedQuery("agent-runs/x/agents", search), "?offset=50&limit=50");
  assert.equal(forwardedQuery("agent-runs/x", search), "");
  assert.equal(forwardedQuery("experiments/x", search), "");
});
