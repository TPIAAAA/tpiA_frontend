import test from "node:test";
import assert from "node:assert/strict";
import { fixtureName, loadFixture } from "../lib/fixture.ts";

test("fixture mode is off unless PLAN2SIM_FIXTURE is set", () => {
  delete process.env.PLAN2SIM_FIXTURE;
  assert.equal(fixtureName(), null);
  process.env.PLAN2SIM_FIXTURE = "  ";
  assert.equal(fixtureName(), null);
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
