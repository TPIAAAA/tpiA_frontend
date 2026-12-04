import type {
  Compilation,
  Item,
  KnowledgeBase,
  SimulationResult,
  TimelineEvent,
} from "./types";
export function field(items: Item[], ...labels: string[]) {
  return items.find((item) =>
    labels.some((label) => item.label.toLowerCase() === label.toLowerCase()),
  );
}
// The plan often gives head counts only as roles (e.g. "8小組(每組4人)" -> 32
// participants), not as the "Expected Participants" field. Fall back to the
// checked participant roles, which are also what the simulation uses.
export function participantCount(kb: KnowledgeBase): Item | undefined {
  const stated = field(kb.overview, "Expected Participants", "預計參加人數");
  if (
    stated?.value &&
    (stated.status === "confirmed" || stated.status === "inferred")
  )
    return stated;
  const roles = (kb.roles ?? []).filter(
    (role) =>
      role.kind === "participant" &&
      (role.status === "confirmed" || role.status === "inferred"),
  );
  if (!roles.length) return stated;
  return {
    label: "Expected Participants",
    value: `${roles.reduce((sum, role) => sum + role.count, 0)} 人`,
    status: roles.every((role) => role.status === "confirmed")
      ? "confirmed"
      : "inferred",
    pages: [...new Set(roles.flatMap((role) => role.pages))],
    quote: roles[0].quote,
    note: roles.map((role) => role.note).filter(Boolean).join("；") || null,
  };
}
export function fact(item?: Item) {
  return item?.value &&
    item.status !== "missing" &&
    item.status !== "unverified"
    ? item.value
    : "待確認";
}
export function clockMinutes(value: string | null) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}
export function clock(value: number) {
  const rounded = Math.round(value);
  const days = Math.floor(rounded / 1440);
  return `${days ? `+${days} 日 ` : ""}${String(Math.floor((rounded % 1440) / 60)).padStart(2, "0")}:${String(rounded % 60).padStart(2, "0")}`;
}
export function timelineOrigin(kb: KnowledgeBase) {
  const starts = kb.timeline
    .map((event) => clockMinutes(event.start))
    .filter((value): value is number => value !== null);
  return starts.length ? Math.min(...starts) : 0;
}
export function matchedActivity(
  event: TimelineEvent,
  compilation: Compilation | null,
) {
  // Same id rules as the backend: the knowledge-base table cell turns "|" into
  // "／" and newlines into spaces (render.py _cell), and a repeated name gets a
  // zero-padded HHMM prefix (extractors.py), e.g. 8:30 -> "0830_".
  const name = event.activity.replace(/\|/g, "／").replace(/\n/g, " ").trim();
  const start = clockMinutes((event.start || "").trim());
  const ids = [name];
  if (start !== null)
    ids.push(
      `${String(Math.floor(start / 60)).padStart(2, "0")}${String(start % 60).padStart(2, "0")}_${name}`,
    );
  return compilation?.ir.activities.find((activity) =>
    ids.includes(activity.id),
  );
}
export function eventTiming(
  event: TimelineEvent,
  kb: KnowledgeBase,
  compilation: Compilation | null,
  result: SimulationResult | null,
  simulated: boolean,
) {
  const plannedStart = clockMinutes(event.start);
  const plannedEnd = clockMinutes(event.end);
  const activity = matchedActivity(event, compilation);
  if (simulated && result && activity) {
    const start = result.events.find(
      (item) =>
        item.activity_id === activity.id &&
        item.event_type === "ACTIVITY_STARTED",
    );
    const end = result.events.find(
      (item) =>
        item.activity_id === activity.id &&
        item.event_type === "ACTIVITY_FINISHED",
    );
    if (start)
      return {
        start: timelineOrigin(kb) + start.sim_time_min,
        end: end ? timelineOrigin(kb) + end.sim_time_min : null,
        matched: true,
      };
  }
  return { start: plannedStart, end: plannedEnd, matched: !simulated };
}
export function issueTitle(path: string) {
  const parts = path.split(".");
  const field = parts.pop();
  const entity = parts.slice(1).join(".");
  const labels: Record<string, string> = {
    capacity: "同時可進行的活動數",
    duration_min: "持續時間（分鐘）",
    planned_start_min: "開始時間（距活動起點的分鐘數）",
    resource_id: "使用場地",
    name: "活動名稱",
    count: "人數",
    depends_on: "前置活動",
  };
  return `${entity ? `${entity} · ` : ""}${labels[field || ""] || field || path}`;
}
export function assumptionValue(path: string, raw: string): unknown {
  if (/\.(capacity|duration_min|planned_start_min|count)$/.test(path)) {
    if (!raw.trim() || !Number.isFinite(Number(raw)))
      throw new Error("請填入有效的數字。");
    const value = Number(raw);
    if (
      value < 0 ||
      (/\.(capacity|duration_min)$/.test(path) && value === 0) ||
      (/\.(capacity|count)$/.test(path) && !Number.isInteger(value))
    )
      throw new Error(
        "請確認數值範圍；容量與人數須為整數，容量與時長須大於 0。",
      );
    return value;
  }
  if (/\.(depends_on|behavior_modules)$/.test(path))
    return raw
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean);
  if (!raw.trim()) throw new Error("請填入確認後的內容。");
  return raw.trim();
}
