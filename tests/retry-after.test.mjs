import test from "node:test";
import assert from "node:assert/strict";
import { parseRetryAfter, waitText } from "../lib/retry.ts";

test("Retry-After accepts seconds and HTTP dates", () => {
  assert.equal(parseRetryAfter("30"), 30);
  assert.equal(parseRetryAfter("0"), 1);
  const now = Date.parse("2026-12-03T10:00:00Z");
  assert.equal(parseRetryAfter("Thu, 03 Dec 2026 10:01:30 GMT", now), 90);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter("soon"), null);
});

test("wait time reads naturally in Chinese", () => {
  assert.equal(waitText(30), "30 秒");
  assert.equal(waitText(90), "2 分鐘");
  assert.equal(waitText(3600), "1 小時");
  assert.equal(waitText(3700), "1 小時 2 分鐘");
});
