import test from "node:test";
import assert from "node:assert/strict";
import { fixtureName, loadFixture, replayResponse } from "../lib/fixture.ts";

test("saved results are used unless PLAN2SIM_FIXTURE is off", () => {
  delete process.env.PLAN2SIM_FIXTURE;
  assert.equal(fixtureName(), "my_plan-gemini");
  process.env.PLAN2SIM_FIXTURE = "  ";
  assert.equal(fixtureName(), "my_plan-gemini");
  process.env.PLAN2SIM_FIXTURE = "off";
  assert.equal(fixtureName(), null);
  delete process.env.PLAN2SIM_FIXTURE;
});

test("fixture names cannot leave the fixtures folder", () => {
  for (const name of ["../secrets", "a/b", "x.json"]) {
    process.env.PLAN2SIM_FIXTURE = name;
    assert.throws(() => fixtureName());
  }
  delete process.env.PLAN2SIM_FIXTURE;
});

test("my_plan-gemini fixture is a complete knowledge response", async () => {
  const data = await loadFixture("my_plan-gemini");
  assert.ok(data.markdown.startsWith("---"));
  assert.equal(data.knowledge_base.timeline.length, 31);
  assert.equal(data.fixture.name, "my_plan-gemini");
  assert.ok(data.fixture.assumptions.length > 0);
  for (const item of data.fixture.assumptions)
    assert.ok(item.field_path && item.rationale);
  // 設定檔和 Agent 模擬參數要一致：人數、seed、人物原型。
  const { profiles, seed } = data.fixture.profiles;
  assert.equal(seed, 42);
  assert.equal(profiles.length, 64);
  const labels = new Set(
    Object.values(data.fixture.agent_params.archetypes.archetypes)
      .flat()
      .map((a) => a.label),
  );
  for (const p of profiles) assert.ok(labels.has(p.attributes.archetype.label));
  // Gemini 那次跑好的結果。
  const { agent_run, study } = data.fixture.results;
  assert.equal(agent_run.status, "DONE");
  assert.equal(agent_run.result.agent_count, 64);
  assert.equal(study.status, "DONE");
  assert.equal(study.result.replications, 200);
});

test("every backend call replays the saved results", async () => {
  const name = "my_plan-gemini";
  const empty = new URLSearchParams();
  const compiled = await replayResponse(name, "POST", "documents/compile", empty);
  assert.equal(compiled.status, 200);
  assert.equal(compiled.body.ir.activities.length, 31);
  const experiment = await replayResponse(name, "POST", "experiments", empty);
  assert.equal((await replayResponse(name, "GET", `experiments/${experiment.body.id}`, empty)).body.status, "DONE");
  const run = await replayResponse(name, "POST", "agent-runs", empty);
  const id = run.body.id;
  const done = await replayResponse(name, "GET", `agent-runs/${id}`, empty);
  assert.equal(done.body.result.agent_count, 64);
  const agents = await replayResponse(name, "GET", `agent-runs/${id}/agents`, new URLSearchParams("offset=50&limit=50"));
  assert.deepEqual([agents.body.total, agents.body.items.length], [64, 14]);
  const mine = await replayResponse(name, "GET", `agent-runs/${id}/events`, new URLSearchParams("agent_id=participant_0001&limit=2000"));
  assert.ok(mine.body.total > 0);
  assert.ok(mine.body.items.every((e) => e.agent_id === "participant_0001"));
  const study = await replayResponse(name, "POST", "studies", empty);
  assert.equal((await replayResponse(name, "GET", `studies/${study.body.id}`, empty)).body.status, "DONE");
  assert.equal((await replayResponse(name, "GET", "agent-runs/unknown", empty)).status, 404);
});
