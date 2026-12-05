import type { JobStatus } from "./types";

/** 等待 ms 毫秒；signal 中止時立即丟出 AbortError。 */
export function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export class JobTimeoutError extends Error {}

/**
 * 輪詢背景工作（Experiment、Agent 世界、情境研究）直到 DONE 或 FAILED。
 * 三種工作的狀態都是 PENDING／RUNNING／DONE／FAILED；FAILED 也會回傳，由呼叫端決定怎麼顯示。
 * 超過 timeoutMs 時丟出 JobTimeoutError，工作仍在後端執行，可之後以 ID 接續查詢。
 */
export async function pollJob<T extends { id: string; status: JobStatus }>(
  initial: T,
  fetchJob: (id: string, signal: AbortSignal) => Promise<T>,
  options: {
    signal: AbortSignal;
    onUpdate?: (job: T) => void;
    intervalMs?: number;
    timeoutMs?: number;
  },
): Promise<T> {
  const { signal, onUpdate, intervalMs = 1500, timeoutMs = 10 * 60 * 1000 } =
    options;
  const deadline = Date.now() + timeoutMs;
  let job = initial;
  while (job.status === "PENDING" || job.status === "RUNNING") {
    if (Date.now() > deadline)
      throw new JobTimeoutError("工作仍在處理中，稍後可再查詢結果。");
    onUpdate?.(job);
    await pause(intervalMs, signal);
    job = await fetchJob(job.id, signal);
  }
  onUpdate?.(job);
  return job;
}
