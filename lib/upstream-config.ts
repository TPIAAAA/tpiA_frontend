export type ApiTransport = "direct" | "digirunner";

export interface UpstreamConfig {
  transport: ApiTransport;
  baseUrl: string;
  headers: Record<string, string>;
}

export class UpstreamConfigurationError extends Error {}

function baseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UpstreamConfigurationError("API 位址格式不正確，請管理者檢查伺服器設定。");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username || url.password || url.search || url.hash
  ) {
    throw new UpstreamConfigurationError("API 位址只可使用 HTTP／HTTPS，且不能包含憑證、查詢參數或片段。");
  }
  return url.toString().replace(/\/+$/, "");
}

export function resolveUpstreamConfig(env: Record<string, string | undefined>): UpstreamConfig {
  const transport = env.API_TRANSPORT || "direct";
  if (transport === "direct") {
    return {
      transport,
      baseUrl: baseUrl(env.BACKEND_API_URL || env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000"),
      headers: {},
    };
  }
  if (transport !== "digirunner") {
    throw new UpstreamConfigurationError("API_TRANSPORT 只能設定為 direct 或 digirunner。");
  }
  if (!env.DIGIRUNNER_BASE_URL || !env.DIGIRUNNER_AUTH_VALUE?.trim()) {
    throw new UpstreamConfigurationError("digiRunner 尚未完成設定：需要 Gateway 位址及專用用戶端授權。此模式不會改走 FastAPI 直連。");
  }
  const name = env.DIGIRUNNER_AUTH_HEADER || "Authorization";
  const forbidden = new Set(["host", "connection", "content-type", "content-length", "transfer-encoding", "cookie", "x-request-id"]);
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || forbidden.has(name.toLowerCase())) {
    throw new UpstreamConfigurationError("digiRunner 授權標頭名稱不正確。");
  }
  const value = env.DIGIRUNNER_AUTH_VALUE.trim();
  if (/[\r\n\0]/.test(value)) {
    throw new UpstreamConfigurationError("digiRunner 授權值格式不正確。");
  }
  return { transport, baseUrl: baseUrl(env.DIGIRUNNER_BASE_URL), headers: { [name]: value } };
}
