import "server-only";

export function backendBase() {
  const value =
    process.env.BACKEND_API_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:8000";
  return value.replace(/\/$/, "");
}
export function upstreamSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(1_200_000)]);
}
export function errorResponse(message: string, status = 502) {
  return Response.json({ detail: message }, { status });
}
