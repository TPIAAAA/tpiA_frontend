import { readFile } from "node:fs/promises";
import path from "node:path";
import type { KnowledgeResponse, PlanFixture } from "./types";

/** 預設使用的資料夾；設成 off 才會改為實際呼叫 AI 與後端。 */
export const DEFAULT_FIXTURE = "my_plan-gemini";
const MAX_PAGE = 2000;

/**
 * 固定結果模式：不論上傳什麼檔案，都使用 fixtures/<名稱> 裡已跑好的結果。
 * 企劃辨識、編譯、時程、Agent 與情境研究全部從檔案重播，不呼叫 AI 或後端，
 * 所以每個人看到的結果都一樣。PLAN2SIM_FIXTURE=off 時關閉。
 */
export function fixtureName(): string | null {
  const name = process.env.PLAN2SIM_FIXTURE?.trim() || DEFAULT_FIXTURE;
  if (name.toLowerCase() === "off") return null;
  // 只接受單純的資料夾名稱，避免讀到 fixtures 以外的檔案。
  if (!/^[\w-]+$/.test(name))
    throw new Error(`PLAN2SIM_FIXTURE 的名稱不正確：${name}`);
  return name;
}

function dir(name: string) {
  return path.join(process.cwd(), "fixtures", name);
}

async function readJson<T>(folder: string, file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(folder, file), "utf8")) as T;
}

export async function loadFixture(name: string): Promise<KnowledgeResponse> {
  const folder = dir(name);
  const [knowledge, assumptions, agentParams, profiles, results] =
    await Promise.all([
      readJson<KnowledgeResponse>(folder, "knowledge.json"),
      readJson<PlanFixture["assumptions"]>(folder, "assumptions.json"),
      readJson<PlanFixture["agent_params"]>(folder, "agent-params.json"),
      readJson<PlanFixture["profiles"]>(folder, "profiles.json"),
      readJson<PlanFixture["results"]>(folder, "results.json"),
    ]);
  return {
    ...knowledge,
    fixture: { name, assumptions, agent_params: agentParams, profiles, results },
  };
}

interface Replay {
  responses: Record<string, { status: number; body: unknown }>;
  pages: Record<string, Record<string, unknown>[]>;
}
const replays = new Map<string, Promise<Replay>>();

/** 後端在錄製當下實際回傳的結果；分頁資料依 offset／limit／agent_id 切出來，和後端相同。 */
export async function replayResponse(
  name: string,
  method: string,
  endpoint: string,
  search: URLSearchParams,
): Promise<{ status: number; body: unknown }> {
  let pending = replays.get(name);
  if (!pending) {
    pending = readJson<Replay>(dir(name), "replay.json");
    replays.set(name, pending);
    pending.catch(() => replays.delete(name));
  }
  const replay = await pending;
  const saved = replay.responses[`${method} ${endpoint}`];
  if (saved) return saved;
  const items = method === "GET" ? replay.pages[endpoint] : undefined;
  if (!items) return { status: 404, body: { detail: "找不到這筆執行" } };
  const offset = Math.max(0, Number(search.get("offset")) || 0);
  const limit = Math.min(MAX_PAGE, Math.max(1, Number(search.get("limit")) || 500));
  const agent = search.get("agent_id");
  const list = agent ? items.filter((item) => item.agent_id === agent) : items;
  return {
    status: 200,
    body: { total: list.length, offset, limit, items: list.slice(offset, offset + limit) },
  };
}
