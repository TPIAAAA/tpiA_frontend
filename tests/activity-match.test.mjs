import test from "node:test";
import assert from "node:assert/strict";
import { matchedActivity } from "../lib/activity.ts";

const compilation = (...ids) => ({ ir: { activities: ids.map((id) => ({ id })) } });
const event = (start, activity) => ({ start, activity });

test("repeated names match the backend's zero-padded HHMM id", () => {
  const c = compilation("0830_報到", "1330_報到");
  assert.equal(matchedActivity(event("8:30", "報到"), c)?.id, "0830_報到");
  assert.equal(matchedActivity(event("13:30", "報到"), c)?.id, "1330_報到");
});

test("names are cleaned the way the knowledge-base table cells are", () => {
  const c = compilation("開幕／致詞 主持人", "0900_A／B");
  assert.equal(matchedActivity(event("9:00", " 開幕|致詞\n主持人 "), c)?.id, "開幕／致詞 主持人");
  assert.equal(matchedActivity(event("09:00", "A|B"), c)?.id, "0900_A／B");
});

test("no start time still matches a plain id", () => {
  assert.equal(matchedActivity(event(null, "閉幕"), compilation("閉幕"))?.id, "閉幕");
  assert.equal(matchedActivity(event(null, "閉幕"), null), undefined);
});
