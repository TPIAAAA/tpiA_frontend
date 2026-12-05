"use client";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { getAgentRunAgents } from "../lib/api";
import type {
  AgentFinalState,
  AgentProfile,
  AgentRun,
  AttributeProvenance,
  Page,
  PlanFixture,
} from "../lib/types";
import { Pager } from "./agent-run-panel";

const PAGE_SIZE = 50;
const roleLabels: Record<string, string> = {
  participant: "學員",
  staff: "工作人員",
};
const attributeLabels: Record<string, string> = {
  walking_speed_mps: "步行速度（m/s）",
  participation_willingness: "參與意願（0–1）",
  arrival_offset_min: "抵達時間（相對開場，分）",
  patience_min: "可忍受等候（分）",
  info_seeking: "遇到問題時詢問的傾向（0–1）",
  topic_preferences: "活動偏好",
  experience_level: "經驗程度",
  service_time_mean_min: "服務一人平均時間（分）",
  responsiveness: "反應速度（0–1）",
  group_id: "小隊",
  group_size: "小隊人數",
  group_role: "小隊角色",
  team_id: "工作組",
  team_role: "工作組角色",
};
const valueLabels: Record<string, string> = {
  novice: "新手",
  regular: "一般",
  senior: "資深",
  leader: "隊長",
  lead: "組長",
  member: "成員",
  lecture: "講座",
  workshop: "工作坊",
  social: "社交",
};
const distributionLabels: Record<string, string> = {
  normal: "常態分布",
  lognormal: "對數常態分布",
  beta: "Beta 分布",
  probit: "Probit 轉換",
  dirichlet: "Dirichlet 分布",
  categorical: "依比例抽選",
  categorical_group_sizes: "依小隊人數分組",
  sequential: "依序編組",
};
/** 設定檔裡不直接列成屬性的欄位。 */
const HIDDEN = new Set(["population_meta", "provenance", "archetype"]);

const num = (value: number, digits = 2) =>
  new Intl.NumberFormat("zh-TW", { maximumFractionDigits: digits }).format(
    value,
  );

/** participant_g0_0003 → 第 4 小隊；staff_t1_02 → 工作組 3（後端以尾碼 + 1 對應小隊編號）。 */
export function groupLabel(id: unknown): string {
  if (typeof id !== "string" || !id) return "—";
  const tail = /_(\d+)$/.exec(id);
  if (!tail) return id;
  const n = Number(tail[1]) + 1;
  return id.startsWith("staff") ? `工作組 ${n}` : `第 ${n} 小隊`;
}
function formatValue(name: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (name === "group_id" || name === "team_id") return groupLabel(value);
  if (typeof value === "number") return num(value);
  if (typeof value === "string") return valueLabels[value] ?? value;
  if (typeof value === "object" && !Array.isArray(value))
    return Object.entries(value as Record<string, unknown>)
      .map(([key, v]) =>
        typeof v === "number"
          ? `${valueLabels[key] ?? key} ${num(v * 100, 0)}%`
          : `${valueLabels[key] ?? key} ${String(v)}`,
      )
      .join("・");
  return JSON.stringify(value);
}
function formatParams(params: Record<string, unknown> | undefined): string {
  if (!params) return "—";
  return Object.entries(params)
    .map(([key, value]) =>
      typeof value === "object" && value !== null
        ? `${key} ${JSON.stringify(value)}`
        : `${key} ${String(value)}`,
    )
    .join("、");
}
function summary(profile: AgentProfile): string {
  const a = profile.attributes;
  const pick = (name: string, unit = "") =>
    typeof a[name] === "number" || typeof a[name] === "string"
      ? `${formatValue(name, a[name])}${unit}`
      : null;
  const parts =
    profile.role === "staff"
      ? [
          pick("experience_level"),
          pick("service_time_mean_min") && `服務 ${pick("service_time_mean_min", " 分／人")}`,
          pick("responsiveness") && `反應 ${pick("responsiveness")}`,
        ]
      : [
          pick("walking_speed_mps") && `步行 ${pick("walking_speed_mps", " m/s")}`,
          pick("participation_willingness") && `意願 ${pick("participation_willingness")}`,
          pick("patience_min") && `耐心 ${pick("patience_min", " 分")}`,
        ];
  return parts.filter(Boolean).join("・") || "—";
}
function teamOf(profile: AgentProfile) {
  return profile.attributes.group_id ?? profile.attributes.team_id;
}

export function AgentProfilesPanel({
  fixture,
  run,
}: {
  fixture: PlanFixture | null;
  run: AgentRun | null;
}) {
  return fixture ? (
    <FixtureProfiles fixture={fixture} />
  ) : (
    <RunAgents run={run} />
  );
}

function FixtureProfiles({ fixture }: { fixture: PlanFixture }) {
  const profiles = fixture.profiles.profiles;
  const archetypeSet = fixture.agent_params.archetypes;
  const [role, setRole] = useState("all");
  const [archetype, setArchetype] = useState("all");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const counts = useMemo(() => {
    const byRole = new Map<string, number>();
    const byArchetype = new Map<string, number>();
    const teams = new Set<string>();
    for (const p of profiles) {
      byRole.set(p.role, (byRole.get(p.role) ?? 0) + 1);
      const label = p.attributes.archetype?.label;
      if (label) byArchetype.set(label, (byArchetype.get(label) ?? 0) + 1);
      const team = teamOf(p);
      if (typeof team === "string") teams.add(team);
    }
    return { byRole, byArchetype, teams: teams.size };
  }, [profiles]);
  const archetypeLabels = [...counts.byArchetype.keys()];
  const filtered = profiles.filter(
    (p) =>
      (role === "all" || p.role === role) &&
      (archetype === "all" || p.attributes.archetype?.label === archetype) &&
      (!query.trim() ||
        p.agent_id.includes(query.trim()) ||
        groupLabel(teamOf(p)).includes(query.trim())),
  );
  const shown = filtered.slice(offset, offset + PAGE_SIZE);
  const page: Page<AgentProfile> = {
    total: filtered.length,
    offset,
    limit: PAGE_SIZE,
    items: shown,
  };
  function filter(update: () => void) {
    update();
    setOffset(0);
    setOpen(null);
  }

  return (
    <>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h3>Agent 名單與設定檔</h3>
            <p className="muted">
              「Agent 現場模擬」使用的就是這 {profiles.length} 位 Agent：用同一組人口參數與
              seed {fixture.profiles.seed} 產生，人物原型由{" "}
              {fixture.profiles.archetypes_model || "LLM"} 依活動內容產生。
            </p>
          </div>
          <span className="tag">示範資料</span>
        </div>
        <div className="stat-row">
          <div>
            <span>Agent 總數</span>
            <strong>{profiles.length}</strong>
          </div>
          {[...counts.byRole].map(([name, count]) => (
            <div key={name}>
              <span>{roleLabels[name] ?? name}</span>
              <strong>{count}</strong>
            </div>
          ))}
          <div>
            <span>人物類型</span>
            <strong>{archetypeLabels.length} 種</strong>
          </div>
          <div>
            <span>小隊與工作組</span>
            <strong>{counts.teams} 組</strong>
          </div>
        </div>
        <p className="notice warm section-space">{fixture.profiles.note}</p>
      </section>

      {archetypeSet && (
        <section className="panel section-space">
          <h3>人物類型（Archetype）</h3>
          <p className="muted">
            每位 Agent 會被分配一種人物類型，帶入對應的目標。括號內是分配到的人數。
          </p>
          {Object.entries(archetypeSet.archetypes).map(([name, list]) => (
            <Fragment key={name}>
              <h4 className="section-space">{roleLabels[name] ?? name}</h4>
              <div className="check-grid archetype-grid">
                {list.map((item) => (
                  <article key={item.label}>
                    <h4>
                      {item.label}
                      <span className="muted">
                        （{counts.byArchetype.get(item.label) ?? 0} 位）
                      </span>
                    </h4>
                    <ul className="muted">
                      {item.goals.map((goal) => (
                        <li key={goal}>{goal}</li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </Fragment>
          ))}
        </section>
      )}

      <section className="panel section-space">
        <div className="section-heading">
          <h3>每位 Agent 的設定檔</h3>
          <span className="tag">符合條件 {filtered.length} 位</span>
        </div>
        <div className="actions profile-filters">
          <select
            aria-label="角色"
            value={role}
            onChange={(e) => filter(() => setRole(e.target.value))}
          >
            <option value="all">全部角色</option>
            {[...counts.byRole.keys()].map((name) => (
              <option key={name} value={name}>
                {roleLabels[name] ?? name}
              </option>
            ))}
          </select>
          <select
            aria-label="人物類型"
            value={archetype}
            onChange={(e) => filter(() => setArchetype(e.target.value))}
          >
            <option value="all">全部人物類型</option>
            {archetypeLabels.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
          <input
            aria-label="搜尋 Agent 或小隊"
            placeholder="搜尋 Agent 編號或小隊，例如「第 3 小隊」"
            value={query}
            onChange={(e) => filter(() => setQuery(e.target.value))}
          />
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>角色</th>
                <th>小隊／工作組</th>
                <th>人物類型</th>
                <th>目標</th>
                <th>主要特徵</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <Fragment key={p.agent_id}>
                  <tr>
                    <td>
                      <code>{p.agent_id}</code>
                    </td>
                    <td>{roleLabels[p.role] ?? p.role}</td>
                    <td>{groupLabel(teamOf(p))}</td>
                    <td>{p.attributes.archetype?.label ?? "—"}</td>
                    <td>{p.goals.join("；") || "—"}</td>
                    <td>{summary(p)}</td>
                    <td>
                      <button
                        aria-expanded={open === p.agent_id}
                        onClick={() =>
                          setOpen(open === p.agent_id ? null : p.agent_id)
                        }
                      >
                        {open === p.agent_id ? "收合" : "設定檔"}
                      </button>
                    </td>
                  </tr>
                  {open === p.agent_id && (
                    <tr className="profile-detail">
                      <td colSpan={7}>
                        <ProfileDetail profile={p} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <Pager
          page={page}
          disabled={false}
          onPage={(next) => {
            setOffset(next);
            setOpen(null);
          }}
        />
      </section>
    </>
  );
}

function ProfileDetail({ profile }: { profile: AgentProfile }) {
  const provenance = profile.attributes.provenance ?? {};
  const rows = Object.entries(profile.attributes).filter(
    ([name]) => !HIDDEN.has(name),
  );
  return (
    <div className="profile-card">
      <table>
        <thead>
          <tr>
            <th>屬性</th>
            <th>值</th>
            <th>怎麼產生</th>
            <th>參數</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, value]) => {
            const source: AttributeProvenance | undefined = provenance[name];
            return (
              <tr key={name}>
                <td>{attributeLabels[name] ?? name}</td>
                <td>{formatValue(name, value)}</td>
                <td>
                  {source
                    ? `${distributionLabels[source.distribution] ?? source.distribution}${
                        source.calibrated === false ? "（未校準）" : ""
                      }`
                    : "—"}
                  {source?.note && <small className="muted">{source.note}</small>}
                </td>
                <td className="muted">
                  {formatParams(source?.params)}
                  {source?.clip && `；範圍 ${source.clip.join("～")}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 非示範模式：列出最近一次參加者行為模擬的 Agent（後端只回傳角色、小隊與目標）。 */
function RunAgents({ run }: { run: AgentRun | null }) {
  const [agents, setAgents] = useState<Page<AgentFinalState> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const runId = run?.status === "DONE" ? run.id : null;

  async function load(id: string, offset: number) {
    controller.current?.abort();
    const operation = new AbortController();
    controller.current = operation;
    setBusy(true);
    setError("");
    try {
      setAgents(
        await getAgentRunAgents(
          id,
          { offset, limit: PAGE_SIZE },
          operation.signal,
        ),
      );
    } catch (problem) {
      if (!operation.signal.aborted)
        setError(
          problem instanceof Error ? problem.message : "Agent 名單讀取失敗。",
        );
    } finally {
      if (!operation.signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    setAgents(null);
    if (runId) void load(runId, 0);
    return () => controller.current?.abort();
  }, [runId]);

  if (!runId)
    return (
      <section className="panel">
        <h3>Agent 名單與設定檔</h3>
        <p className="muted">
          完成「活動時程模擬」後，系統會跑一次參加者行為模擬，這裡會列出所有 Agent。
        </p>
      </section>
    );
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h3>Agent 名單</h3>
          <p className="muted">
            最近一次參加者行為模擬使用的 Agent。後端只回傳角色、小隊與目標，數值特徵（步行速度、耐心等）沒有對外提供。
          </p>
        </div>
        <span className="tag">共 {agents?.total ?? "…"} 位</span>
      </div>
      {error && (
        <p className="simulation-error" role="alert">
          {error}
        </p>
      )}
      {agents && (
        <>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>角色</th>
                  <th>行為</th>
                  <th>小隊／工作組</th>
                  <th>人物類型</th>
                  <th>目標</th>
                </tr>
              </thead>
              <tbody>
                {agents.items.map((a) => (
                  <tr key={a.agent_id}>
                    <td>
                      <code>{a.agent_id}</code>
                    </td>
                    <td>{a.role}</td>
                    <td>{roleLabels[a.behavior] ?? a.behavior}</td>
                    <td>{groupLabel(a.group_id)}</td>
                    <td>{a.profile?.archetype ?? "—"}</td>
                    <td>{a.profile?.goals.join("；") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={agents}
            disabled={busy}
            onPage={(offset) => void load(runId, offset)}
          />
        </>
      )}
    </section>
  );
}
