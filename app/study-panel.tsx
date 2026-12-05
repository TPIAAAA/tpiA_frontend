"use client";
import { useEffect, useRef, useState } from "react";
import { createStudy, getStudy } from "../lib/api";
import { JobTimeoutError, pollJob } from "../lib/jobs";
import type {
  EventModel,
  KpiDiff,
  KpiName,
  Study,
  StudyRisk,
  StudyScenario,
} from "../lib/types";

const num = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("zh-TW", { maximumFractionDigits: digits }).format(
        value,
      );
const kpiLabels: Record<KpiName, string> = {
  makespan_min: "全場結束時間（分）",
  total_delay_min: "累計延誤（分）",
  max_delay_min: "單一活動最大延誤（分）",
  delayed_activities: "延誤的活動數",
};
const riskTypeLabels: Record<string, string> = {
  SCHEDULE_DELAY: "時程延誤",
  DEPENDENCY_PROPAGATION: "延誤往後傳遞",
  RESOURCE_CONTENTION: "場地搶用",
};

/** 把後端的情境名稱轉成看得懂的說明。 */
export function scenarioTitle(scenario: Pick<StudyScenario, "name" | "injected_events">) {
  const name = scenario.name.replace(/^baseline-?/, "");
  if (!name) return "基準（照企劃）";
  const scale = /^stress-duration-x([\d.]+)$/.exec(name);
  if (scale) return `所有活動時長 ×${scale[1]}`;
  const late = /^stress-late-(.+)$/.exec(name);
  if (late) {
    const minutes = scenario.injected_events.find(
      (e) => e.activity_id === late[1],
    )?.minutes;
    return `「${late[1]}」晚 ${minutes ?? "?"} 分鐘開始`;
  }
  const add = /^alternative-add-(.+)$/.exec(name);
  if (add) return `「${add[1]}」多一個可同時使用的名額`;
  return scenario.name;
}
/** 後端時間沒有時區時視為 UTC，轉成台灣時間顯示。 */
function utcTime(value: string) {
  const time = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(time.getTime())
    ? value
    : time.toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
}
function diffText(diff: KpiDiff | undefined) {
  if (!diff) return "—";
  const sign = diff.mean_diff > 0 ? "+" : "";
  return `${sign}${num(diff.mean_diff)}（${num(diff.ci_low)}～${num(diff.ci_high)}）`;
}
function riskScore(risk: StudyRisk) {
  return risk.frequency * risk.mean_delay_min;
}

export function StudyPanel({
  model,
  saved,
}: {
  model: EventModel | null;
  /** 示範模式：先顯示 Gemini 那次跑好的研究結果。 */
  saved?: Study | null;
}) {
  const [replications, setReplications] = useState(
    String(saved?.result?.replications ?? 200),
  );
  const [study, setStudy] = useState<Study | null>(saved ?? null);
  const showingSaved = !!saved && study === saved;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAllRisks, setShowAllRisks] = useState(false);
  const [kpi, setKpi] = useState<KpiName>("total_delay_min");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  if (!model)
    return (
      <section className="panel">
        <h3>模擬量化風險</h3>
        <p className="muted">
          請先完成「活動時程模擬」，才能用同一份模型跑多次模擬、比較壓力情境與找出延誤來源。
        </p>
      </section>
    );

  async function run(existing?: Study) {
    if (busy || !model) return;
    const count = Number(replications);
    if (!existing && (!Number.isInteger(count) || count < 2 || count > 1000)) {
      setError("模擬次數要在 2～1000 之間。");
      return;
    }
    controller.current?.abort();
    const operation = new AbortController();
    controller.current = operation;
    const { signal } = operation;
    setBusy(true);
    setError("");
    if (!existing) setStudy(null);
    try {
      const created = existing
        ? await getStudy(existing.id, signal)
        : await createStudy(model, { replications: count }, signal);
      const done = await pollJob(created, getStudy, {
        signal,
        onUpdate: setStudy,
      });
      if (done.status === "FAILED")
        throw new Error(done.error || "情境研究失敗，請稍後重試。");
    } catch (problem) {
      if (signal.aborted) return;
      setError(
        problem instanceof JobTimeoutError
          ? "研究仍在後端處理中，稍後按「查詢結果」接續。"
          : problem instanceof Error
            ? problem.message
            : "情境研究暫時無法完成，請稍後重試。",
      );
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const report = study?.status === "DONE" ? study.result : null;
  const baseline = report?.scenarios.find((s) => s.vs_baseline === null);
  const others = report?.scenarios.filter((s) => s.vs_baseline !== null) ?? [];
  const risks = [...(report?.risks ?? [])].sort(
    (a, b) => riskScore(b) - riskScore(a),
  );
  const shownRisks = showAllRisks ? risks : risks.slice(0, 8);
  return (
    <>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h3>模擬量化風險（情境研究）</h3>
            <p className="muted">
              用後端模型把整天跑很多次（每次活動時長隨機變化），比較「照企劃」和各種壓力情境，找出最常發生、影響最大的延誤與它的來源。頻率是模型條件下的結果，不是真實機率。
            </p>
          </div>
          <span className="tag">
            {showingSaved
              ? "Gemini 跑好的結果"
              : study?.status === "DONE"
              ? "研究完成"
              : study?.status === "FAILED"
                ? "研究失敗"
                : busy
                  ? study?.status === "RUNNING"
                    ? "執行中"
                    : "排隊中"
                  : "尚未執行"}
          </span>
        </div>
        <div className="actions">
          <label className="inline-field">
            每個情境模擬
            <input
              inputMode="numeric"
              value={replications}
              disabled={busy}
              onChange={(e) => setReplications(e.target.value)}
            />
            次
          </label>
          <button className="primary" disabled={busy} onClick={() => run()}>
            {busy ? "研究中…" : study ? "重新研究" : "開始情境研究"}
          </button>
          {study && study.status !== "DONE" && study.status !== "FAILED" && !busy && (
            <button onClick={() => run(study)}>查詢結果</button>
          )}
        </div>
        {showingSaved && saved && (
          <p className="notice warm section-space">
            目前顯示的是 Gemini 那次跑好的結果（
            {utcTime(saved.created_at)}，每個情境{" "}
            {saved.result?.replications} 次）。按「重新研究」會用目前的後端即時重算；後端在
            12-04 加入「休息時間可吸收延誤」的規則，重算的延誤會比這份少。
          </p>
        )}
        {error && (
          <p className="simulation-error" role="alert">
            {error}
          </p>
        )}
      </section>

      {report && baseline && (
        <>
          <section className="panel section-space">
            <h3>照企劃進行時（{report.replications} 次模擬）</h3>
            <div className="stat-row">
              {(Object.keys(kpiLabels) as KpiName[]).map((name) => (
                <div key={name}>
                  <span>{kpiLabels[name]}</span>
                  <strong>{num(baseline.kpi[name].mean)}</strong>
                  <small className="muted">
                    95% 區間 {num(baseline.kpi[name].ci_low)}～
                    {num(baseline.kpi[name].ci_high)}・最壞 5%：
                    {num(baseline.kpi[name].p95)}
                  </small>
                </div>
              ))}
            </div>
          </section>

          <section className="panel section-space">
            <div className="section-heading">
              <div>
                <h3>最需要注意的延誤</h3>
                <p className="muted">
                  依「發生頻率 × 平均延誤」排序。「移除後可減少」是把這條延誤來源拿掉重跑的結果，用來檢查因果是否成立。
                </p>
              </div>
              <span className="tag">共 {risks.length} 項</span>
            </div>
            <div className="risk-list">
              {shownRisks.map((risk, index) => (
                <article className="risk-card" key={index}>
                  <div className="risk-heading">
                    <h4>
                      {risk.activity_id}
                      {risk.cause_id && risk.cause_id !== risk.activity_id
                        ? `（被「${risk.cause_id}」拖延）`
                        : ""}
                    </h4>
                    <span className="tag warm">
                      {riskTypeLabels[risk.risk_type] || risk.risk_type}
                    </span>
                  </div>
                  <p>
                    <span>發生頻率</span>
                    {num(risk.frequency * 100, 0)}% 的模擬中延誤超過門檻
                  </p>
                  <p>
                    <span>平均延誤</span>
                    {num(risk.mean_delay_min)} 分鐘
                  </p>
                  {risk.counterfactual_reduction_min !== null && (
                    <p>
                      <span>移除後可減少</span>
                      {num(risk.counterfactual_reduction_min)} 分鐘
                      {risk.counterfactual_supported === false &&
                        "（重跑未支持這條因果）"}
                    </p>
                  )}
                  {risk.candidate_chain.length > 1 && (
                    <details>
                      <summary>延誤傳遞路徑（{risk.candidate_chain.length} 站）</summary>
                      <p>{risk.candidate_chain.join(" → ")}</p>
                    </details>
                  )}
                </article>
              ))}
            </div>
            {risks.length > 8 && (
              <button
                className="text-button"
                onClick={() => setShowAllRisks(!showAllRisks)}
              >
                {showAllRisks ? "只看前 8 項" : `顯示全部 ${risks.length} 項`}
              </button>
            )}
          </section>

          <section className="panel section-space">
            <div className="section-heading">
              <div>
                <h3>壓力與替代情境比較</h3>
                <p className="muted">
                  和「照企劃」相比的平均差異（括號內為 95% 區間）；正數代表變差。
                </p>
              </div>
              <select
                aria-label="比較指標"
                value={kpi}
                onChange={(e) => setKpi(e.target.value as KpiName)}
              >
                {(Object.keys(kpiLabels) as KpiName[]).map((name) => (
                  <option key={name} value={name}>
                    {kpiLabels[name]}
                  </option>
                ))}
              </select>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>情境</th>
                    <th>平均</th>
                    <th>相對照企劃</th>
                  </tr>
                </thead>
                <tbody>
                  {[...others]
                    .sort(
                      (a, b) =>
                        (b.vs_baseline?.[kpi].mean_diff ?? 0) -
                        (a.vs_baseline?.[kpi].mean_diff ?? 0),
                    )
                    .map((scenario) => (
                      <tr key={scenario.name}>
                        <td>{scenarioTitle(scenario)}</td>
                        <td>{num(scenario.kpi[kpi].mean)}</td>
                        <td>{diffText(scenario.vs_baseline?.[kpi])}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel section-space">
            <h3>改善建議</h3>
            {report.optimization.proposals.length === 0 ? (
              <p className="muted">
                在目前限制下（每個場地最多多一個可同時使用的名額），沒有找到經獨立驗證確實能改善的方案。
              </p>
            ) : (
              <div className="check-grid">
                {report.optimization.proposals.map((proposal, index) => (
                  <article key={index}>
                    <h4>
                      {Object.entries(
                        proposal.changes.resource_capacity_deltas || {},
                      )
                        .map(([resource, n]) => `「${resource}」+${n}`)
                        .join("、")}
                    </h4>
                    <p className="muted">
                      {kpiLabels.total_delay_min}：
                      {diffText(proposal.validation.total_delay_min)}
                      {proposal.estimated_cost !== null &&
                        `・估計成本 ${num(proposal.estimated_cost)}`}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="panel section-space">
            <h4>研究限制</h4>
            <ul className="muted">
              {report.limitations.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
