/** 前端代理允許轉送的後端路徑（/api/v1 之後）與方法；不在清單上的一律 404。 */
const routes: Record<string, string[]> = {
  health: ["GET"],
  "models/demo": ["GET"],
  "simulations/demo/run": ["POST"],
  "documents/knowledge": ["POST"],
  "documents/compile": ["POST"],
  experiments: ["POST"],
  "agent-runs": ["POST"],
  studies: ["POST"],
};
// 以 ID 查詢的 GET 路徑（ID 只允許英數與 -，避免拼出其他上游路徑）。
const idRoutes = [
  /^experiments\/[a-zA-Z0-9-]+$/,
  /^agent-runs\/[a-zA-Z0-9-]+(\/(events|agents))?$/,
  /^studies\/[a-zA-Z0-9-]+$/,
];
// 各 GET 路徑可轉送的查詢參數；其他參數一律丟棄。
const allowedQuery: [RegExp, string[]][] = [
  [/^agent-runs\/[^/]+\/events$/, ["offset", "limit", "agent_id"]],
  [/^agent-runs\/[^/]+\/agents$/, ["offset", "limit"]],
];
export function forwardedQuery(endpoint: string, search: URLSearchParams) {
  const names = allowedQuery.find(([pattern]) => pattern.test(endpoint))?.[1];
  if (!names) return "";
  const out = new URLSearchParams();
  for (const name of names) {
    const value = search.get(name);
    if (value !== null && value.length <= 200) out.set(name, value);
  }
  const text = out.toString();
  return text ? `?${text}` : "";
}
export function allowedMethods(endpoint: string): string[] {
  return (
    routes[endpoint] ||
    (idRoutes.some((pattern) => pattern.test(endpoint)) ? ["GET"] : [])
  );
}
