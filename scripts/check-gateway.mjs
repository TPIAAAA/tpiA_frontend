import assert from "node:assert/strict";
import { resolveUpstreamConfig } from "../lib/upstream-config.ts";

const config = resolveUpstreamConfig({ ...process.env, API_TRANSPORT: "digirunner" });
async function request(endpoint, body) {
  const response = await fetch(`${config.baseUrl}/api/v1/${endpoint}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...config.headers, "Content-Type": "application/json", "X-Request-ID": crypto.randomUUID() },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status}`);
  return { response, data: await response.json() };
}
try {
  assert.equal((await request("health")).data.status, "ok");
  const model = (await request("models/demo")).data;
  assert.ok(Array.isArray(model.activities) && model.activities.length > 0);
  console.log("PASS Gateway health + demo model");
  if (process.argv.includes("--run-demo")) {
    const result = (await request("simulations/demo/run", { seed: 42 })).data;
    assert.equal(result.completed_activities, model.activities.length);
    console.log("PASS Gateway POST demo simulation");
  }
  if (process.argv.includes("--experiment")) {
    const created = await request("experiments", { model, seed: 42 });
    assert.equal(created.response.status, 202);
    let experiment = created.data;
    for (let attempt = 0; attempt < 40 && ["PENDING", "RUNNING"].includes(experiment.status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      experiment = (await request(`experiments/${encodeURIComponent(experiment.id)}`)).data;
    }
    assert.equal(experiment.status, "DONE", "Experiment did not complete");
    assert.equal(experiment.result.completed_activities, model.activities.length);
    console.log("PASS Gateway asynchronous experiment + parameterized result URL");
  }
  // 新端點：Agent 世界（含分頁查詢參數）與情境研究。Gateway 要先手動註冊這六條路徑。
  async function waitFor(path, job, attempts = 120) {
    for (let attempt = 0; attempt < attempts && ["PENDING", "RUNNING"].includes(job.status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      job = (await request(`${path}/${encodeURIComponent(job.id)}`)).data;
    }
    return job;
  }
  if (process.argv.includes("--agent-run")) {
    const created = await request("agent-runs", { model, seed: 42, population: "conference" });
    assert.equal(created.response.status, 202);
    const run = await waitFor("agent-runs", created.data);
    assert.equal(run.status, "DONE", `Agent run did not complete: ${run.error ?? run.status}`);
    assert.ok(run.result.agent_count > 0);
    const id = encodeURIComponent(run.id);
    const agents = (await request(`agent-runs/${id}/agents?offset=1&limit=2`)).data;
    assert.equal(agents.offset, 1, "Gateway dropped the offset query parameter");
    assert.equal(agents.limit, 2, "Gateway dropped the limit query parameter");
    assert.ok(agents.items.length <= 2 && agents.total === run.result.agent_count);
    const agentId = agents.items[0]?.agent_id;
    const events = (await request(`agent-runs/${id}/events?limit=5&agent_id=${encodeURIComponent(agentId)}`)).data;
    assert.equal(events.limit, 5);
    assert.ok(events.items.every(event => event.agent_id === agentId), "Gateway dropped the agent_id filter");
    console.log("PASS Gateway agent run + paged agents/events with query parameters");
  }
  if (process.argv.includes("--study")) {
    const created = await request("studies", { model, seed: 42, replications: 5 });
    assert.equal(created.response.status, 202);
    const study = await waitFor("studies", created.data);
    assert.equal(study.status, "DONE", `Study did not complete: ${study.error ?? study.status}`);
    assert.ok(Array.isArray(study.result.scenarios) && study.result.scenarios.length > 0);
    assert.ok(Array.isArray(study.result.risks));
    console.log("PASS Gateway scenario study");
  }
} catch (error) {
  console.error("FAIL", error.message);
  process.exitCode = 1;
}
