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
} catch (error) {
  console.error("FAIL", error.message);
  process.exitCode = 1;
}
