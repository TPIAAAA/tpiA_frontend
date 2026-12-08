import { fixtureName } from "../../../lib/fixture";
// Wake the LLM GPU when the page opens. Modal shuts the GPU down after 5 idle
// minutes and the next request waits ~2 minutes for it to boot, so start that
// boot while the user is still choosing a file. The request runs in the
// background: this route answers at once and never exposes the key or URL.
export const runtime = "nodejs";

const REPEAT_MS = 4 * 60 * 1000; // the GPU stays up 5 minutes after a request
let lastWake = 0;

export async function POST() {
  // 示範模式不呼叫 AI，也就不需要叫醒 GPU。
  if (activeFixture())
    return Response.json({ started: false, fixture: true });
  const base = process.env.LLM_BASE_URL?.replace(/\/$/, "");
  const key = process.env.LLM_API_KEY;
  if (!base || !key) return Response.json({ started: false }, { status: 503 });
  const now = Date.now();
  if (now - lastWake < REPEAT_MS) return Response.json({ started: false });
  lastWake = now;
  // /models is the lightest call; the first one waits for the container to boot.
  void fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
    signal: AbortSignal.timeout(20 * 60 * 1000),
  }).catch(() => {
    lastWake = 0; // let the next page load try again
  });
  return Response.json({ started: true });
}

function activeFixture() {
  try {
    return fixtureName() !== null;
  } catch {
    return true; // 設定錯誤時也不要呼叫 AI
  }
}
