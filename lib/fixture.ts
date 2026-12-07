import { readFile } from "node:fs/promises";
import path from "node:path";
import type { KnowledgeResponse, PlanFixture } from "./types";

/**
 * 示範模式：設定 PLAN2SIM_FIXTURE=<fixtures 底下的資料夾> 後，企劃辨識不呼叫 LLM，
 * 不論上傳什麼檔案都回傳這份預先產生的結果；編譯、時程、Agent 與情境研究仍由後端實際計算。
 */
export function fixtureName(): string | null {
  const name = process.env.PLAN2SIM_FIXTURE?.trim();
  if (!name) return null;
  // 只接受單純的資料夾名稱，避免讀到 fixtures 以外的檔案。
  if (!/^[\w-]+$/.test(name))
    throw new Error(`PLAN2SIM_FIXTURE 的名稱不正確：${name}`);
  return name;
}

async function readJson<T>(dir: string, file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(dir, file), "utf8")) as T;
}

export async function loadFixture(name: string): Promise<KnowledgeResponse> {
  const dir = path.join(process.cwd(), "fixtures", name);
  const [knowledge, assumptions, agentParams, profiles, results] =
    await Promise.all([
      readJson<KnowledgeResponse>(dir, "knowledge.json"),
      readJson<PlanFixture["assumptions"]>(dir, "assumptions.json"),
      readJson<PlanFixture["agent_params"]>(dir, "agent-params.json"),
      readJson<PlanFixture["profiles"]>(dir, "profiles.json"),
      readJson<PlanFixture["results"]>(dir, "results.json"),
    ]);
  return {
    ...knowledge,
    fixture: { name, assumptions, agent_params: agentParams, profiles, results },
  };
}
