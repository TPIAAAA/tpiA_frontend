import type {
  Analysis,
  Assumption,
  Compilation,
  Experiment,
  KnowledgeResponse,
  EventModel,
} from "./types";
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail: unknown,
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
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(
      "服務回傳格式不正確，請稍後重試。",
      response.status,
      null,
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
          : "處理失敗，請確認資料或稍後重試。";
    throw new ApiError(message, response.status, detail);
  }
  return data as T;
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
