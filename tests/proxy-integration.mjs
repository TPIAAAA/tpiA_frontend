import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";

const requests = [];
const auth = "test-only-service-credential";
let app;
const upstream = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  requests.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
  res.setHeader("Content-Type", "application/json");
  if (req.url.endsWith("/experiments/denied")) {
    res.writeHead(403).end(JSON.stringify({ detail: "Denied" }));
  } else if (req.url.endsWith("/documents/knowledge")) {
    res.writeHead(429, { "Retry-After": "3600" }).end(JSON.stringify({ detail: "請求太頻繁：每小時最多 10 次，請 3600 秒後再試" }));
  } else if (req.url.endsWith("/documents/compile")) {
    res.writeHead(422).end(JSON.stringify({ detail: { issues: [{ field_path: "resources.room.capacity" }] } }));
  } else {
    res.end(JSON.stringify({ status: "ok", completed_activities: 4 }));
  }
});
before(async () => {
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3102", "-H", "127.0.0.1"], {
    env: {
      ...process.env, PLAN2SIM_FIXTURE: "off", NEXT_TELEMETRY_DISABLED: "1", API_TRANSPORT: "digirunner",
      DIGIRUNNER_BASE_URL: `http://127.0.0.1:${upstream.address().port}/gateway`,
      DIGIRUNNER_AUTH_HEADER: "X-Api-Key", DIGIRUNNER_AUTH_VALUE: auth,
      BACKEND_API_URL: "http://127.0.0.1:1",
    },
    stdio: "ignore",
  });
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch("http://127.0.0.1:3102/api/backend/health")).status === 200) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Test Next.js server did not start.");
}, { timeout: 30_000 });
after(async () => {
  if (app && app.exitCode === null) {
    app.kill("SIGTERM");
    await Promise.race([once(app, "exit"), new Promise(resolve => setTimeout(resolve, 3000))]);
  }
  upstream.closeAllConnections();
  await new Promise(resolve => upstream.close(resolve));
});
test("the real Next.js proxy preserves Gateway prefix, attaches service auth and a request ID", async () => {
  const response = await fetch("http://127.0.0.1:3102/api/backend/health", { headers: { "X-Api-Key": "browser-cannot-override-service-auth" } });
  assert.equal(response.status, 200);
  const request = requests.at(-1);
  assert.equal(request.url, "/gateway/api/v1/health");
  assert.equal(request.headers["x-api-key"], auth);
  assert.equal(response.headers.get("x-plan2sim-upstream"), "digirunner");
  assert.equal(response.headers.get("x-request-id"), request.headers["x-request-id"]);
  assert.ok(!(await response.text()).includes(auth));
});
test("JSON POST body survives Gateway routing", async () => {
  const response = await fetch("http://127.0.0.1:3102/api/backend/simulations/demo/run", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seed: 42 }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(requests.at(-1).body), { seed: 42 });
  assert.equal(requests.at(-1).method, "POST");
});
test("multipart uploads retain the file and assumptions; 422 details survive", async () => {
  const form = new FormData();
  form.set("file", new File(["synthetic-camp-plan"], "sample.md", { type: "text/markdown" }));
  form.set("assumptions", "[]");
  const response = await fetch("http://127.0.0.1:3102/api/backend/documents/compile", { method: "POST", body: form });
  assert.equal(response.status, 422);
  assert.equal((await response.json()).detail.issues[0].field_path, "resources.room.capacity");
  assert.match(requests.at(-1).headers["content-type"], /^multipart\/form-data; boundary=/);
  assert.match(requests.at(-1).body, /synthetic-camp-plan/);
  assert.match(requests.at(-1).body, /name="assumptions"/);
});
test("knowledge rate limits keep 429 and the Retry-After header", async () => {
  const form = new FormData();
  form.set("file", new File(["synthetic-camp-plan"], "sample.md", { type: "text/markdown" }));
  const response = await fetch("http://127.0.0.1:3102/api/backend/documents/knowledge", { method: "POST", body: form });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "3600");
  assert.match((await response.json()).detail, /3600 秒/);
});
test("agent-run paging keeps offset, limit and agent_id through the proxy", async () => {
  const response = await fetch("http://127.0.0.1:3102/api/backend/agent-runs/run-1/events?offset=50&limit=50&agent_id=P-001&evil=1");
  assert.equal(response.status, 200);
  assert.equal(requests.at(-1).url, "/gateway/api/v1/agent-runs/run-1/events?offset=50&limit=50&agent_id=P-001");
  assert.equal(requests.at(-1).method, "GET");
});
test("Gateway denies stay 403 without exposing the service credential", async () => {
  const response = await fetch("http://127.0.0.1:3102/api/backend/experiments/denied");
  assert.equal(response.status, 403);
  assert.equal(requests.at(-1).url, "/gateway/api/v1/experiments/denied");
  const body = await response.text();
  assert.ok(!body.includes(auth));
  assert.match(body, /授權/);
});
test("unknown endpoints are not forwarded", async () => {
  const count = requests.length;
  assert.equal((await fetch("http://127.0.0.1:3102/api/backend/not-allowed")).status, 404);
  assert.equal(requests.length, count);
});
