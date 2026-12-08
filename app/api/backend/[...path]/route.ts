import {
  backendConfig,
  errorResponse,
  requestUpstream,
  upstreamSignal,
} from "../../../../lib/server-api";
import { UpstreamConfigurationError } from "../../../../lib/upstream-config";
import { randomUUID } from "node:crypto";
import { allowedMethods, forwardedQuery } from "../../../../lib/proxy-routes";
import { fixtureName, loadFixture, replayResponse } from "../../../../lib/fixture";

export const runtime = "nodejs";
export const maxDuration = 1200;
const MAX_FILE = 20 * 1024 * 1024;
async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const endpoint = path.join("/");
  const allowed = allowedMethods(endpoint);
  if (!allowed.includes(request.method))
    return errorResponse("找不到這項服務。", 404);
  let body: FormData | string | undefined;
  const headers = new Headers();
  const requestId = randomUUID();
  headers.set("X-Request-ID", requestId);
  const started = Date.now();
  const signal = upstreamSignal(request.signal);
  let fixture: string | null;
  try {
    fixture = fixtureName();
  } catch (error) {
    console.error(JSON.stringify({ event: "plan2sim.api.fixture_error", requestId, error: String(error) }));
    return errorResponse("固定結果設定不正確，請管理者確認 PLAN2SIM_FIXTURE。", 500);
  }
  if (fixture) return fixtureResponse(fixture, request, endpoint, requestId);
  try {
    const config = backendConfig();
    for (const [name, value] of Object.entries(config.headers)) headers.set(name, value);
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
    const response = await requestUpstream(
      `${config.baseUrl}/api/v1/${endpoint}${forwardedQuery(endpoint, new URL(request.url).searchParams)}`,
      { method: request.method, body, headers, signal },
    );
    console.info(JSON.stringify({
      event: "plan2sim.api.response", requestId, transport: config.transport,
      method: request.method, endpoint, status: response.status, durationMs: Date.now() - started,
    }));
    if (config.transport === "digirunner" && [401, 403].includes(response.status)) {
      return Response.json({ detail: "digiRunner 拒絕 API 存取，請管理者確認專用用戶端授權與 API 權限。" }, {
        status: response.status, headers: { "X-Request-ID": requestId, "X-Plan2Sim-Upstream": config.transport },
      });
    }
    if (response.status === 404 && endpoint.startsWith("documents/")) {
      return errorResponse(
        config.transport === "digirunner"
          ? "企劃辨識路徑不存在，請確認 digiRunner 已註冊文件 API，且上游為包含 Annie 文件 API 的後端版本。"
          : "後端尚未提供企劃辨識服務，請確認已啟動包含 Annie 分支文件 API 的後端版本。",
        503,
      );
    }
    const responseHeaders = new Headers({
      "Content-Type": response.contentType || "application/json",
      "Cache-Control": "no-store",
      "X-Request-ID": requestId,
      "X-Plan2Sim-Upstream": config.transport,
    });
    // 429 / 503 的等待秒數（後端 knowledge 請求限制，或 Gateway 限流）。
    if (response.retryAfter) responseHeaders.set("Retry-After", response.retryAfter);
    return new Response(response.text, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch (error) {
    if (error instanceof UpstreamConfigurationError) return errorResponse(error.message, 503);
    if (request.signal.aborted) return errorResponse("已取消這次處理。", 499);
    if (signal.aborted)
      return errorResponse("服務回應逾時，請稍後重試。", 504);
    return errorResponse("無法連線到活動分析後端，請確認服務已啟動。", 503);
  }
}

/** 固定結果模式：全部從 fixtures 重播，不呼叫後端，每個人看到的結果都一樣。 */
async function fixtureResponse(name: string, request: Request, endpoint: string, requestId: string) {
  const headers = { "Cache-Control": "no-store", "X-Request-ID": requestId, "X-Plan2Sim-Upstream": "fixture" };
  try {
    if (request.method === "POST" && endpoint.startsWith("documents/")) {
      if (Number(request.headers.get("content-length")) > MAX_FILE + 64 * 1024)
        return errorResponse("檔案不能超過 20 MB。", 413);
      const file = (await request.formData()).get("file");
      if (!(file instanceof File) || !file.size || file.size > MAX_FILE)
        return errorResponse("請提供 20 MB 以內的非空白檔案。", 400);
      if (endpoint === "documents/knowledge")
        return Response.json(await loadFixture(name), { headers });
    }
    const { status, body } = await replayResponse(name, request.method, endpoint, new URL(request.url).searchParams);
    return Response.json(body, { status, headers });
  } catch (error) {
    console.error(JSON.stringify({ event: "plan2sim.api.fixture_error", requestId, endpoint, error: String(error) }));
    return errorResponse("讀取已跑好的結果失敗，請管理者確認 fixtures 資料夾。", 500);
  }
}
export { proxy as GET, proxy as POST };
