import { fixtureName } from "../../../lib/fixture";
import {
  AgentError,
  readKnowledge,
  runAnalysis,
} from "../../../lib/analysis-agent";
import { errorResponse, upstreamSignal } from "../../../lib/server-api";
export const runtime = "nodejs";
export const maxDuration = 1200;
export async function POST(request: Request) {
  if (activeFixture())
    return errorResponse("示範模式不呼叫 AI 分析，風險請看模擬量化分析。", 409);
  try {
    const body = await request.text();
    if (body.length > 1_000_000)
      return errorResponse("活動資料過大，請分批處理。", 413);
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return errorResponse("無法讀取活動資料。", 400);
    }
    const kb = readKnowledge(parsed?.knowledge_base);
    const analysis = await runAnalysis(kb, upstreamSignal(request.signal));
    return Response.json(analysis, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof AgentError)
      return errorResponse(error.message, error.status);
    if (request.signal.aborted) return errorResponse("已取消分析。", 499);
    if (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    )
      return errorResponse("AI 分析逾時，請稍後重試。", 504);
    return errorResponse("AI 分析暫時無法完成，請稍後重試。");
  }
}

function activeFixture() {
  try {
    return fixtureName() !== null;
  } catch {
    return true; // 設定錯誤時也不要呼叫 AI
  }
}
