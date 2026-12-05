"use client";
import { useEffect, useRef, useState } from "react";
import {
  createAgentRun,
  getAgentRun,
  getAgentRunAgents,
  getAgentRunEvents,
} from "../lib/api";
import { JobTimeoutError, pollJob } from "../lib/jobs";
import type {
  AgentEvent,
  AgentFinalState,
  AgentRun,
  AgentRunParams,
  AgentRunResult,
  ArchetypeSet,
  EventModel,
  Page,
  PopulationPreset,
} from "../lib/types";
import { POPULATION_PRESETS } from "../lib/types";

const presets = Object.entries(POPULATION_PRESETS) as [
  PopulationPreset,
  string,
][];
const leaveLabels: Record<string, string> = {
  agenda_finished: "活動結束後離開",
  schedule_done: "排定任務完成",
  shift_over: "工作人員下班",
  low_willingness: "參與意願低，提早離開",
  impatient_leave: "等太久，提早離開",
  required_closed: "錯過必要活動（如報到）",
};
const actionLabels: Record<string, string> = {
  MOVE: "移動",
  JOIN: "排隊",
  ATTEND: "參加",
  REST: "休息",
  LEAVE: "離場",
  WAIT: "等待",
  ASK: "詢問",
  DISPATCH: "調度",
  SERVE: "服務",
};
const PAGE_SIZE = 50;
const num = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("zh-TW", { maximumFractionDigits: digits }).format(
        value,
      );

/** 從「時段一A關 1vs2」這類名稱找出小隊編號。 */
export function teamsFromName(name: string): number[] {
  const match = /(\d+)\s*vs\s*(\d+)/i.exec(name);
  return match ? [Number(match[1]), Number(match[2])] : [];
}
/** 依 key 排序後序列化，比對兩次模擬結果用。 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
/** 模擬結果是否相同（不比人物原型的中繼資料與說明文字）。 */
export function sameResult(a: AgentRunResult, b: AgentRunResult) {
  const strip = ({ archetypes: _a, note: _n, ...rest }: AgentRunResult) => rest;
  return canonical(strip(a)) === canonical(strip(b));
}
function parseTeams(text: string): (number | string)[] {
  return text
    .split(/[,，、\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

/** 把 AgentRunParams 轉回表單欄位（示範模式預先帶入設定用）。 */
function formFromParams(params: AgentRunParams | null | undefined) {
  const overrides = (params?.population_overrides ?? {}) as {
    group_size_weights?: Record<string, number>;
    roles?: {
      participant?: {
        behavior_params?: { group_assignments?: Record<string, (number | string)[]> };
      };
    };
  };
  const sizes = Object.keys(overrides.group_size_weights ?? {});
  const assignments =
    overrides.roles?.participant?.behavior_params?.group_assignments ?? {};
  return {
    groupSize: sizes.length === 1 ? sizes[0] : "",
    seats: Object.fromEntries(
      Object.entries(params?.seats ?? {}).map(([id, n]) => [id, String(n)]),
    ),
    teams: Object.fromEntries(
      Object.entries(assignments).map(([id, list]) => [id, list.join(", ")]),
    ),
  };
}

export function AgentRunPanel({
  model,
  eventName,
  preset,
  initialRun,
  savedRun,
}: {
  model: EventModel | null;
  eventName: string;
  /** 預先帶入的設定（示範模式）。 */
  preset?: AgentRunParams | null;
  /** 上傳時已經跑完的 Agent 模擬；還沒自己跑過時直接顯示它。 */
  initialRun?: AgentRun | null;
  /** 示範模式：Gemini 那次跑好的結果，用來比對。 */
  savedRun?: AgentRun | null;
}) {
  const initial = formFromParams(preset);
  const [population, setPopulation] = useState<PopulationPreset>(
    preset?.population ?? (/營/.test(eventName) ? "camp" : "conference"),
  );
  const [schedule, setSchedule] = useState<"engine" | "agents">(
    preset?.schedule ?? "engine",
  );
  const [groupSize, setGroupSize] = useState(initial.groupSize);
  const [seats, setSeats] = useState<Record<string, string>>(initial.seats);
  const [teams, setTeams] = useState<Record<string, string>>(initial.teams);
  const [archetypeMode, setArchetypeMode] = useState<
    "none" | "reuse" | "generate"
  >(preset?.archetypes ? "reuse" : "none");
  const [savedArchetypes, setSavedArchetypes] = useState<ArchetypeSet | null>(
    preset?.archetypes ?? null,
  );
  const [run, setRun] = useState<AgentRun | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [agents, setAgents] = useState<Page<AgentFinalState> | null>(null);
  const [events, setEvents] = useState<Page<AgentEvent> | null>(null);
  const [eventAgent, setEventAgent] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  // 上傳時跑完的模擬直接帶進來，不用再按一次。
  useEffect(() => {
    if (initialRun?.status !== "DONE" || run || busy) return;
    setRun(initialRun);
    const signal = start();
    Promise.all([
      loadAgents(initialRun.id, 0, signal),
      loadEvents(initialRun.id, 0, null, signal),
    ]).catch((problem) => {
      if (!signal.aborted) setError((problem as Error).message);
    });
  }, [initialRun?.id, initialRun?.status]);

  if (!model)
    return (
      <section className="panel">
        <h3>Agent 現場模擬</h3>
        <p className="muted">
          請先完成「活動時程模擬」（補齊缺漏資料、編譯出模擬模型），才能模擬每位參加者與工作人員的行動。
        </p>
      </section>
    );
  const activities = model.activities;
  const totalAgents = model.agents.reduce((sum, a) => sum + a.count, 0);

  function start() {
    controller.current?.abort();
    const operation = new AbortController();
    controller.current = operation;
    return operation.signal;
  }
  function buildParams(): AgentRunParams {
    const seatMap: Record<string, number> = {};
    for (const [id, raw] of Object.entries(seats)) {
      if (!raw.trim()) continue;
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1)
        throw new Error(`「${id}」的座位數要是正整數。`);
      seatMap[id] = value;
    }
    const assignments: Record<string, (number | string)[]> = {};
    for (const [id, raw] of Object.entries(teams)) {
      const list = parseTeams(raw);
      if (list.length) assignments[id] = list;
    }
    const overrides: Record<string, unknown> = {};
    if (groupSize.trim()) {
      const size = Number(groupSize);
      if (!Number.isInteger(size) || size < 1)
        throw new Error("小隊人數要是正整數。");
      overrides.group_size_weights = { [String(size)]: 1.0 };
    }
    if (Object.keys(assignments).length)
      overrides.roles = {
        participant: { behavior_params: { group_assignments: assignments } },
      };
    return {
      population,
      schedule,
      seats: seatMap,
      population_overrides: Object.keys(overrides).length ? overrides : null,
      generate_archetypes:
        archetypeMode === "generate" ? { event: eventName || null } : null,
      archetypes: archetypeMode === "reuse" ? savedArchetypes : null,
    };
  }
  async function loadAgents(id: string, offset: number, signal: AbortSignal) {
    setAgents(
      await getAgentRunAgents(id, { offset, limit: PAGE_SIZE }, signal),
    );
  }
  async function loadEvents(
    id: string,
    offset: number,
    agentId: string | null,
    signal: AbortSignal,
  ) {
    setEvents(
      await getAgentRunEvents(
        id,
        { offset, limit: PAGE_SIZE, agent_id: agentId },
        signal,
      ),
    );
  }
  async function runAgents() {
    if (busy || !model) return;
    setError("");
    let params: AgentRunParams;
    try {
      params = buildParams();
    } catch (problem) {
      setError((problem as Error).message);
      return;
    }
    const signal = start();
    setBusy(true);
    setRun(null);
    setAgents(null);
    setEvents(null);
    setEventAgent(null);
    try {
      const created = await createAgentRun(model, params, signal);
      const done = await pollJob(created, getAgentRun, {
        signal,
        onUpdate: setRun,
        // Qwen 產生人物原型時 Modal 冷啟動可能要數分鐘。
        timeoutMs: (archetypeMode === "generate" ? 30 : 10) * 60 * 1000,
      });
      if (done.status === "FAILED")
        throw new Error(done.error || "Agent 模擬失敗，請調整設定後重試。");
      if (done.result?.archetypes) setSavedArchetypes(done.result.archetypes.set);
      await Promise.all([
        loadAgents(done.id, 0, signal),
        loadEvents(done.id, 0, null, signal),
      ]);
    } catch (problem) {
      if (signal.aborted) return;
      setError(
        problem instanceof JobTimeoutError
          ? "模擬仍在後端處理中，稍後按「查詢結果」接續。"
          : problem instanceof Error
            ? problem.message
            : "Agent 模擬暫時無法完成，請稍後重試。",
      );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function refresh() {
    if (!run || busy) return;
    const signal = start();
    setBusy(true);
    setError("");
    try {
      const next = await getAgentRun(run.id, signal);
      setRun(next);
      if (next.status === "DONE")
        await Promise.all([
          loadAgents(next.id, 0, signal),
          loadEvents(next.id, 0, eventAgent, signal),
        ]);
    } catch (problem) {
      if (!signal.aborted) setError((problem as Error).message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function page(kind: "agents" | "events", offset: number, agentId = eventAgent) {
    if (!run || busy) return;
    const signal = start();
    setBusy(true);
    try {
      if (kind === "agents") await loadAgents(run.id, offset, signal);
      else {
        setEventAgent(agentId);
        await loadEvents(run.id, offset, agentId, signal);
      }
    } catch (problem) {
      if (!signal.aborted) setError((problem as Error).message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  function fillTeamsFromNames() {
    const next = { ...teams };
    for (const activity of activities) {
      const found = teamsFromName(activity.id);
      if (found.length && !next[activity.id]?.trim())
        next[activity.id] = found.join(", ");
    }
    setTeams(next);
  }

  const result = run?.status === "DONE" ? run.result : null;
  const sameAsSaved =
    result && savedRun?.result ? sameResult(result, savedRun.result) : null;
  const leaveTotal = result
    ? Object.values(result.leave_reasons).reduce((a, b) => a + b, 0)
    : 0;
  return (
    <>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h3>Agent 現場模擬</h3>
            <p className="muted">
              模擬每位參加者與工作人員的抵達、排隊、入座、休息與離場。模型共 {totalAgents}{" "}
              人
              {totalAgents === 0 && "：企劃沒有角色人數，請先在缺漏資料補上 agents 人數"}
              。參數未校準，結果只代表這組假設下的情況。
            </p>
          </div>
          <span className="tag">
            {run?.status === "DONE"
              ? "模擬完成"
              : run?.status === "FAILED"
                ? "模擬失敗"
                : busy
                  ? run?.status === "RUNNING"
                    ? "執行中"
                    : "排隊中"
                  : "尚未執行"}
          </span>
        </div>
        <div className="agent-form">
          <label>
            參加者類型
            <select
              value={population}
              disabled={busy}
              onChange={(e) => setPopulation(e.target.value as PopulationPreset)}
            >
              {presets.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            活動時間
            <select
              value={schedule}
              disabled={busy}
              onChange={(e) => setSchedule(e.target.value as "engine" | "agents")}
            >
              <option value="engine">照時程進行（人潮不影響活動時間）</option>
              <option value="agents">排隊與講者超時會延後活動</option>
            </select>
          </label>
          <label>
            每小隊人數
            <input
              inputMode="numeric"
              placeholder="例如 4（分隊活動才需要）"
              value={groupSize}
              disabled={busy}
              onChange={(e) => setGroupSize(e.target.value)}
            />
          </label>
          <fieldset>
            <legend>人物原型（目標與興趣）</legend>
            <label className="radio">
              <input
                type="radio"
                checked={archetypeMode === "none"}
                disabled={busy}
                onChange={() => setArchetypeMode("none")}
              />
              不使用
            </label>
            <label className="radio">
              <input
                type="radio"
                checked={archetypeMode === "reuse"}
                disabled={busy || !savedArchetypes}
                onChange={() => setArchetypeMode("reuse")}
              />
              {preset?.archetypes && savedArchetypes === preset.archetypes
                ? "使用示範資料的人物原型"
                : "重播上次產生的原型"}
              {!savedArchetypes && "（尚無）"}
            </label>
            <label className="radio">
              <input
                type="radio"
                checked={archetypeMode === "generate"}
                disabled={busy || !!preset}
                onChange={() => setArchetypeMode("generate")}
              />
              由 Qwen 產生{preset ? "（示範模式不使用）" : "（冷啟動可能要數分鐘）"}
            </label>
          </fieldset>
        </div>
        <details className="seat-table">
          <summary>
            各活動座位上限與指派小隊（
            {Object.values(seats).filter((v) => v.trim()).length} 項座位、
            {Object.values(teams).filter((v) => v.trim()).length} 項指派）
          </summary>
          <p className="muted">
            座位留空代表不限；指派小隊填編號（如 1, 2），只有這些小隊會去該活動，適合分隊闖關。
          </p>
          <button type="button" disabled={busy} onClick={fillTeamsFromNames}>
            從活動名稱帶入小隊（如「1vs2」）
          </button>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>活動</th>
                  <th>座位上限</th>
                  <th>指派小隊</th>
                </tr>
              </thead>
              <tbody>
                {activities.map((activity) => (
                  <tr key={activity.id}>
                    <td>{activity.id}</td>
                    <td>
                      <input
                        aria-label={`${activity.id} 座位上限`}
                        inputMode="numeric"
                        value={seats[activity.id] || ""}
                        disabled={busy}
                        onChange={(e) =>
                          setSeats({ ...seats, [activity.id]: e.target.value })
                        }
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`${activity.id} 指派小隊`}
                        value={teams[activity.id] || ""}
                        disabled={busy}
                        onChange={(e) =>
                          setTeams({ ...teams, [activity.id]: e.target.value })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        {error && (
          <p className="simulation-error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            className="primary"
            disabled={busy || totalAgents === 0}
            onClick={runAgents}
          >
            {busy ? "模擬中…" : run ? "重新模擬" : "開始 Agent 模擬"}
          </button>
          {run && run.status !== "DONE" && run.status !== "FAILED" && !busy && (
            <button onClick={refresh}>查詢結果</button>
          )}
        </div>
      </section>

      {result && run && (
        <>
          <section className="panel section-space">
            {sameAsSaved !== null && (
              <p className={`notice ${sameAsSaved ? "same" : "warm"}`}>
                {sameAsSaved
                  ? "這次後端即時模擬的結果，和 Gemini 那次跑好的結果完全相同。"
                  : "這次的設定或後端版本和 Gemini 那次不同，結果有差異。"}
              </p>
            )}
            <div className="stat-row">
              <div>
                <span>模擬人數</span>
                <strong>{result.agent_count}</strong>
              </div>
              <div>
                <span>隊長調度次數</span>
                <strong>{result.dispatches}</strong>
              </div>
              <div>
                <span>活動完成</span>
                <strong>
                  {result.activities.completed_activities}／
                  {result.activities.total_activities}
                </strong>
              </div>
              <div>
                <span>最後結束</span>
                <strong>{num(result.activities.makespan_min, 0)} 分</strong>
              </div>
            </div>
            <h4>離場原因</h4>
            <ul className="bar-list">
              {Object.entries(result.leave_reasons)
                .sort((a, b) => b[1] - a[1])
                .map(([reason, count]) => (
                  <li key={reason}>
                    <span>{leaveLabels[reason] || reason}</span>
                    <span className="bar">
                      <span
                        style={{
                          width: `${leaveTotal ? (count / leaveTotal) * 100 : 0}%`,
                        }}
                      />
                    </span>
                    <strong>{count} 人</strong>
                  </li>
                ))}
            </ul>
            {result.warnings.length > 0 && (
              <div className="notice warm">
                {result.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}
            {result.archetypes && (
              <p className="muted">
                人物原型：
                {result.archetypes.generated ? "本次由 Qwen 產生" : "重播先前產生的原型"}
                （
                {Object.entries(result.archetypes.set.archetypes)
                  .map(([role, list]) => `${role} ${list.length} 種`)
                  .join("、")}
                ）
              </p>
            )}
            <p className="muted">{result.note}</p>
          </section>

          <section className="panel section-space">
            <h3>各活動的人潮</h3>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>活動</th>
                    <th>參加</th>
                    <th>待到結束</th>
                    <th>最長隊伍</th>
                    <th>平均等候</th>
                    <th>超出座位</th>
                    <th>開始延誤</th>
                  </tr>
                </thead>
                <tbody>
                  {activities.map((activity) => {
                    const stats = result.activity_stats[activity.id];
                    return (
                      <tr key={activity.id}>
                        <td>{activity.id}</td>
                        <td>{result.joined[activity.id] ?? 0}</td>
                        <td>{result.completed[activity.id] ?? 0}</td>
                        <td>{stats ? stats.max_queue : "—"}</td>
                        <td>
                          {stats?.mean_service_wait_min != null
                            ? `${num(stats.mean_service_wait_min)} 分`
                            : "—"}
                        </td>
                        <td>{stats ? stats.max_overflow : "—"}</td>
                        <td>
                          {num(result.activities.delays_min[activity.id] ?? 0)} 分
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {agents && (
            <section className="panel section-space">
              <div className="section-heading">
                <h3>每位 Agent 的最終狀態</h3>
                <Pager
                  page={agents}
                  disabled={busy}
                  onPage={(offset) => page("agents", offset)}
                />
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Agent</th>
                      <th>角色</th>
                      <th>行為</th>
                      <th>小隊</th>
                      <th>狀態</th>
                      <th>最後位置</th>
                      <th>原型</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {agents.items.map((agent) => (
                      <tr key={agent.agent_id}>
                        <td>{agent.agent_id}</td>
                        <td>{agent.role}</td>
                        <td>{agent.behavior}</td>
                        <td>{agent.group_id || "—"}</td>
                        <td>{agent.status}</td>
                        <td>{agent.location || "—"}</td>
                        <td>{agent.profile?.archetype || "—"}</td>
                        <td>
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={() => page("events", 0, agent.agent_id)}
                          >
                            看行動
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {events && (
            <section className="panel section-space">
              <div className="section-heading">
                <div>
                  <h3>
                    行動紀錄{eventAgent ? `：${eventAgent}` : "（全部）"}
                  </h3>
                  {eventAgent && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => page("events", 0, null)}
                    >
                      顯示全部 Agent
                    </button>
                  )}
                </div>
                <Pager
                  page={events}
                  disabled={busy}
                  onPage={(offset) => page("events", offset)}
                />
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>時間（分）</th>
                      <th>Agent</th>
                      <th>行動</th>
                      <th>目標</th>
                      <th>原因</th>
                      <th>結果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.items.map((event) => (
                      <tr key={event.sequence}>
                        <td>{num(event.sim_time_min)}</td>
                        <td>{event.agent_id}</td>
                        <td>{actionLabels[event.action] || event.action}</td>
                        <td>{event.target || "—"}</td>
                        <td>{event.reason || "—"}</td>
                        <td>{event.accepted ? "執行" : "被拒絕"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

export function Pager<T>({
  page,
  disabled,
  onPage,
}: {
  page: Page<T>;
  disabled: boolean;
  onPage: (offset: number) => void;
}) {
  const from = page.total ? page.offset + 1 : 0;
  const to = Math.min(page.offset + page.limit, page.total);
  return (
    <div className="pager">
      <button
        disabled={disabled || page.offset === 0}
        onClick={() => onPage(Math.max(0, page.offset - page.limit))}
      >
        上一頁
      </button>
      <span className="muted">
        {from}–{to}／共 {page.total} 筆
      </span>
      <button
        disabled={disabled || to >= page.total}
        onClick={() => onPage(page.offset + page.limit)}
      >
        下一頁
      </button>
    </div>
  );
}
