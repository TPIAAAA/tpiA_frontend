import type {
  AgentEvent,
  AgentFinalState,
  AgentRun,
  AgentRunParams,
  Analysis,
  Assumption,
  Compilation,
  Experiment,
  KnowledgeResponse,
  EventModel,
  Page,
  Study,
  StudyParams,
} from "./types";
import { parseRetryAfter, waitText } from "./retry";
export { waitText };
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail: unknown,
    /** 429／503 時後端（或 Gateway）要求等待的秒數；沒有提供時為 null。 */
    public retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}
export async function requestJson<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store" });
  const text = await response.text();
  const retryAfter =
    response.status === 429 || response.status === 503
      ? parseRetryAfter(response.headers.get("Retry-After"))
      : null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(
      response.status === 429
        ? tooManyRequests(retryAfter)
        : "服務回傳格式不正確，請稍後重試。",
      response.status,
      null,
      retryAfter,
    );
  }
  options.signal?.throwIfAborted();
  if (!response.ok) {
    const detail = (data as { detail?: unknown }).detail;
    const message =
      typeof detail === "string"
        ? detail
        : typeof detail === "object" && detail && "message" in detail
          ? String(detail.message)
          : response.status === 429
            ? tooManyRequests(retryAfter)
            : "處理失敗，請確認資料或稍後重試。";
    throw new ApiError(message, response.status, detail, retryAfter);
  }
  return data as T;
}
function tooManyRequests(seconds: number | null) {
  return seconds
    ? `目前請求太多，請 ${waitText(seconds)}後再試。`
    : "目前請求太多，請稍後再試。";
}
export function buildKnowledge(file: File, signal: AbortSignal) {
  const body = new FormData();
  body.set("file", file);
  return requestJson<KnowledgeResponse>("/api/backend/documents/knowledge", {
    method: "POST",
    body,
    signal,
  });
}
export function analyzeKnowledge(
  knowledge: KnowledgeResponse,
  signal: AbortSignal,
) {
  return requestJson<Analysis>("/api/insights", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ knowledge_base: knowledge.knowledge_base }),
    signal,
  });
}
export function compileKnowledge(
  markdown: string,
  assumptions: Assumption[],
  signal: AbortSignal,
) {
  const body = new FormData();
  body.set(
    "file",
    new File([markdown], "activity-knowledge.md", { type: "text/markdown" }),
  );
  body.set("assumptions", JSON.stringify(assumptions));
  return requestJson<Compilation>("/api/backend/documents/compile", {
    method: "POST",
    body,
    signal,
  });
}
export function createExperiment(model: EventModel, signal: AbortSignal) {
  return requestJson<Experiment>("/api/backend/experiments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, seed: 42 }),
    signal,
  });
}
export function getExperiment(id: string, signal: AbortSignal) {
  return requestJson<Experiment>(
    `/api/backend/experiments/${encodeURIComponent(id)}`,
    { signal },
  );
}
export function runDemo() {
  return requestJson("/api/backend/simulations/demo/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seed: 42 }),
  });
}
export function checkHealth() {
  return requestJson<{ status: string }>("/api/backend/health");
}

// ---------------------------------------------------------------- Agent 世界
const SEED = 42;
function postJson<T>(path: string, body: unknown, signal: AbortSignal) {
  return requestJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}
function query(params: Record<string, string | number | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== null && value !== undefined && value !== "")
      search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}
export function createAgentRun(
  model: EventModel,
  params: AgentRunParams,
  signal: AbortSignal,
) {
  return postJson<AgentRun>(
    "/api/backend/agent-runs",
    { model, seed: SEED, ...params },
    signal,
  );
}
export function getAgentRun(id: string, signal: AbortSignal) {
  return requestJson<AgentRun>(
    `/api/backend/agent-runs/${encodeURIComponent(id)}`,
    { signal },
  );
}
export function getAgentRunEvents(
  id: string,
  page: { offset?: number; limit?: number; agent_id?: string | null },
  signal: AbortSignal,
) {
  return requestJson<Page<AgentEvent>>(
    `/api/backend/agent-runs/${encodeURIComponent(id)}/events${query(page)}`,
    { signal },
  );
}
export function getAgentRunAgents(
  id: string,
  page: { offset?: number; limit?: number },
  signal: AbortSignal,
) {
  return requestJson<Page<AgentFinalState>>(
    `/api/backend/agent-runs/${encodeURIComponent(id)}/agents${query(page)}`,
    { signal },
  );
}

// ---------------------------------------------------------------- 情境研究
export function createStudy(
  model: EventModel,
  params: StudyParams,
  signal: AbortSignal,
) {
  return postJson<Study>(
    "/api/backend/studies",
    { model, seed: SEED, ...params },
    signal,
  );
}
export function getStudy(id: string, signal: AbortSignal) {
  return requestJson<Study>(`/api/backend/studies/${encodeURIComponent(id)}`, {
    signal,
  });
}
