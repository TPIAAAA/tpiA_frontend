import {
  backendBase,
  errorResponse,
  upstreamSignal,
} from "../../../../lib/server-api";

export const runtime = "nodejs";
export const maxDuration = 1200;
const MAX_FILE = 20 * 1024 * 1024;
const routes: Record<string, string[]> = {
  health: ["GET"],
  "models/demo": ["GET"],
  "simulations/demo/run": ["POST"],
  "documents/knowledge": ["POST"],
  "documents/compile": ["POST"],
  experiments: ["POST"],
};
async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const endpoint = path.join("/");
  const allowed =
    routes[endpoint] ||
    (/^experiments\/[a-zA-Z0-9-]+$/.test(endpoint) ? ["GET"] : []);
  if (!allowed.includes(request.method))
    return errorResponse("找不到這項服務。", 404);
  let body: FormData | string | undefined;
  const headers = new Headers();
  try {
    if (request.method === "POST") {
      if (Number(request.headers.get("content-length")) > MAX_FILE + 64 * 1024)
        return errorResponse("檔案不能超過 20 MB。", 413);
      if (endpoint.startsWith("documents/")) {
        const form = await request.formData();
        const file = form.get("file");
        if (!(file instanceof File) || !file.size || file.size > MAX_FILE)
          return errorResponse("請提供 20 MB 以內的非空白檔案。", 400);
        body = new FormData();
        body.set("file", file, file.name);
        if (endpoint.endsWith("compile"))
          body.set("assumptions", String(form.get("assumptions") || "[]"));
      } else {
        body = await request.text();
        if (body.length > 2_000_000)
          return errorResponse("資料過大，請縮小活動內容。", 413);
        headers.set("Content-Type", "application/json");
      }
    }
    const response = await fetch(`${backendBase()}/api/v1/${endpoint}`, {
      method: request.method,
      body,
      headers,
      signal: upstreamSignal(request.signal),
      cache: "no-store",
    });
    const content = await response.text();
    if (response.status === 404 && endpoint.startsWith("documents/")) {
      return errorResponse(
        "後端尚未提供企劃辨識服務，請確認已啟動包含 Annie 分支文件 API 的後端版本。",
        503,
      );
    }
    return new Response(content, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("content-type") || "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (request.signal.aborted) return errorResponse("已取消這次處理。", 499);
    if (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    )
      return errorResponse("服務回應逾時，請稍後重試。", 504);
    return errorResponse("無法連線到活動分析後端，請確認服務已啟動。", 503);
  }
}
export { proxy as GET, proxy as POST };
