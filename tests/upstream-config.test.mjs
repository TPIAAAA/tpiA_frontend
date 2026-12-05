import test from "node:test";
import assert from "node:assert/strict";
import { resolveUpstreamConfig } from "../lib/upstream-config.ts";

test("direct mode preserves existing deployment and never sends Gateway credentials", () => {
  const config = resolveUpstreamConfig({ BACKEND_API_URL: "http://api:8000/", DIGIRUNNER_AUTH_VALUE: "private-key" });
  assert.equal(config.baseUrl, "http://api:8000");
  assert.equal(config.transport, "direct");
  assert.deepEqual(config.headers, {});
});
test("Gateway mode preserves a verified proxy prefix and uses server credentials", () => {
  const config = resolveUpstreamConfig({ API_TRANSPORT: "digirunner", DIGIRUNNER_BASE_URL: "http://gateway:18080/dgrv4/plan2sim/", DIGIRUNNER_AUTH_HEADER: "x-api-key", DIGIRUNNER_AUTH_VALUE: "test-key" });
  assert.equal(config.baseUrl + "/api/v1/health", "http://gateway:18080/dgrv4/plan2sim/api/v1/health");
  assert.deepEqual(config.headers, { "x-api-key": "test-key" });
});
test("incomplete Gateway settings fail closed even when direct backend is available", () => {
  for (const extra of [{}, { DIGIRUNNER_BASE_URL: "http://gateway:18080" }, { DIGIRUNNER_AUTH_VALUE: "test" }]) {
    assert.throws(() => resolveUpstreamConfig({ API_TRANSPORT: "digirunner", BACKEND_API_URL: "http://api:8000", ...extra }), /不會改走/);
  }
});
test("invalid URLs do not leak embedded credentials in errors", () => {
  for (const url of ["file:///tmp/api", "http://user:private-key@gateway", "http://gateway?key=private-key", "http://gateway#private-key", "not-a-url"]) {
    assert.throws(() => resolveUpstreamConfig({ BACKEND_API_URL: url }), error => !error.message.includes("private-key"));
  }
});
test("authorization settings cannot overwrite transport or inject headers", () => {
  const env = { API_TRANSPORT: "digirunner", DIGIRUNNER_BASE_URL: "http://gateway", DIGIRUNNER_AUTH_VALUE: "test" };
  for (const name of ["Host", "Content-Length", "Cookie", "Connection", "X-Request-ID", "bad\r\nname"]) {
    assert.throws(() => resolveUpstreamConfig({ ...env, DIGIRUNNER_AUTH_HEADER: name }));
  }
  assert.throws(() => resolveUpstreamConfig({ ...env, DIGIRUNNER_AUTH_VALUE: "test\r\nx-extra: injected" }));
});
test("invalid transport does not silently become a direct connection", () => {
  assert.throws(() => resolveUpstreamConfig({ API_TRANSPORT: "typo" }), /API_TRANSPORT/);
});
