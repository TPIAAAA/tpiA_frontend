import "server-only";
import http from "node:http";
import https from "node:https";
import { resolveUpstreamConfig } from "./upstream-config";

export function backendConfig() {
  return resolveUpstreamConfig(process.env);
}
export function upstreamSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(1_200_000)]);
}
// Node's built-in fetch gives up after 300 s without response headers, whatever
// the AbortSignal says. node:http has no such limit, so upstreamSignal decides.
export async function requestUpstream(
  url: string,
  init: {
    method: string;
    headers: Headers;
    body?: FormData | string;
    signal: AbortSignal;
  },
) {
  // Request serializes FormData and sets the multipart boundary header.
  const encoded = new Request(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
  });
  const body = Buffer.from(await encoded.arrayBuffer());
  const headers: http.OutgoingHttpHeaders = Object.fromEntries(encoded.headers);
  if (init.body !== undefined) headers["content-length"] = body.length;
  const client = url.startsWith("https:") ? https : http;
  return new Promise<{
    status: number;
    contentType?: string;
    retryAfter?: string;
    text: string;
  }>(
    (resolve, reject) => {
      const request = client.request(
        url,
        { method: init.method, headers, signal: init.signal, agent: false },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("error", reject);
          response.on("end", () =>
            resolve({
              status: response.statusCode ?? 502,
              contentType: response.headers["content-type"],
              retryAfter: headerValue(response.headers["retry-after"]),
              text: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        },
      );
      request.on("error", reject);
      request.end(body);
    },
  );
}
function headerValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
export function errorResponse(message: string, status = 502) {
  return Response.json({ detail: message }, { status });
}
