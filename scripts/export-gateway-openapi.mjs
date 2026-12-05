import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const source = process.env.GATEWAY_OPENAPI_URL || "http://localhost:8000/openapi.json";
const target = process.env.GATEWAY_TARGET_URL;
const output = process.argv[2] || ".gateway/plan2sim-openapi.json";
try {
  if (!target) throw new Error("Set GATEWAY_TARGET_URL to the upstream address verified from the Gateway container.");
  const url = new URL(target);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Invalid Gateway target URL.");
  const response = await fetch(source, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`OpenAPI source: HTTP ${response.status}`);
  const spec = await response.json();
  if (!spec.openapi || !spec.paths?.["/api/v1/health"]) throw new Error("Source is not a Plan2Sim OpenAPI document.");
  spec.servers = [{ url: target.replace(/\/$/, "") }];
  spec.info = { ...spec.info, title: "Plan2Sim Student E Gateway" };
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(spec, null, 2) + "\n");
  console.log(`Prepared ${Object.keys(spec.paths).length} paths in ${output}; this does not register or enable Gateway APIs.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
