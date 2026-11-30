"use client";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  analyzeKnowledge,
  buildKnowledge,
  compileKnowledge,
  createExperiment,
  getExperiment,
} from "../lib/api";
import {
  assumptionValue,
  clock,
  clockMinutes,
  eventTiming,
  fact,
  field,
  issueTitle,
  matchedActivity,
  timelineOrigin,
} from "../lib/activity";
import type {
  Analysis,
  AIRisk,
  Assumption,
  Compilation,
  CompilationIssue,
  Experiment,
  Item,
  KnowledgeResponse,
} from "../lib/types";

type Phase =
  "idle" | "knowledge" | "insights" | "compile" | "pending" | "running";
type Page = "overview" | "flow" | "risks" | "event";
const phaseLabels: Record<Phase, string> = {
  idle: "",
  knowledge: "AI 正在閱讀企劃，整理時間、場地與人員",
  insights: "AI 正在辨識活動類型，逐項分析風險與可能延誤",
  compile: "正在確認活動資訊並準備模擬",
  pending: "模擬已排入佇列，等待執行",
  running: "正在依活動時程與資源計算延誤",
};
const number = (value: number) =>
  new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 1 }).format(value);
function delayText(risk: AIRisk) {
  return risk.delay_min === null || risk.delay_max === null
    ? "延誤時間尚無法估計"
    : risk.delay_min === risk.delay_max
      ? `可能延誤 ${number(risk.delay_min)} 分鐘`
      : `可能延誤 ${number(risk.delay_min)}–${number(risk.delay_max)} 分鐘`;
}
function Fact({ item }: { item?: Item }) {
  return (
    <>
      {fact(item)}
      {item?.value && item.status === "inferred" && (
        <small className="source-label">文件推算</small>
      )}
      {item?.status === "unverified" && (
        <small className="source-label">原文待查證</small>
      )}
    </>
  );
}
function RiskCard({ risk }: { risk: AIRisk }) {
  return (
    <article className="risk-card">
      <div className="risk-heading">
        <h3>{risk.title}</h3>
        <span className="tag warm">{delayText(risk)}</span>
      </div>
      <p>
        <span>可能發生</span>
        {risk.trigger}
      </p>
      <p>
        <span>影響</span>
        {risk.impact}
      </p>
      <div className="response">
        <h4>可以怎麼應對</h4>
        <p>{risk.mitigation}</p>
        {risk.responsible && <p>建議處理窗口 · {risk.responsible}</p>}
      </div>
      <details>
        <summary>查看 AI 估算依據</summary>
        <p>{risk.basis}</p>
      </details>
    </article>
  );
}
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}
export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeResponse | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [compilation, setCompilation] = useState<Compilation | null>(null);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [issues, setIssues] = useState<CompilationIssue[]>([]);
  const [assumptions, setAssumptions] = useState<
    Record<string, { value: string; reason: string }>
  >({});
  const [confirmedAssumptions, setConfirmedAssumptions] = useState<
    Assumption[]
  >([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [aiError, setAiError] = useState("");
  const [simulationError, setSimulationError] = useState("");
  const [page, setPage] = useState<Page>("overview");
  const [selected, setSelected] = useState(0);
  const [minute, setMinute] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(15);
  const [simulated, setSimulated] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const detailHeading = useRef<HTMLHeadingElement | null>(null);
  const busy = phase !== "idle";
  const kb = knowledge?.knowledge_base;
  const result = experiment?.status === "DONE" ? experiment.result : null;
  const times =
    kb?.timeline.map((event) =>
      eventTiming(event, kb, compilation, result, simulated),
    ) || [];
  const firstMinute = kb ? timelineOrigin(kb) : 0;
  const lastMinute = Math.max(
    firstMinute,
    ...times.flatMap((event) => [event.end ?? event.start ?? firstMinute]),
  );
  const timedEvents = times
    .map((time, index) => ({ ...time, index }))
    .filter((event) => event.start !== null)
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const current =
    [...timedEvents]
      .reverse()
      .find((event) => (event.start ?? Infinity) <= minute)?.index ??
    timedEvents[0]?.index ??
    0;
  const selectedEvent = kb?.timeline[selected];
  const insight = analysis?.events.find(
    (event) => event.timeline_index === selected,
  );
  const allRisks =
    analysis?.events.flatMap((event) =>
      event.risks.map((risk) => ({ risk, index: event.timeline_index })),
    ) || [];

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (page !== "flow") setPlaying(false);
  }, [page]);
  useEffect(() => {
    if (page === "event") detailHeading.current?.focus();
  }, [page, selected]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () =>
        setMinute((previous) => {
          return Math.min(previous + speed, lastMinute);
        }),
      500,
    );
    return () => clearInterval(timer);
  }, [playing, speed, lastMinute]);

  useEffect(() => {
    if (playing && minute >= lastMinute) setPlaying(false);
  }, [playing, minute, lastMinute]);

  function startOperation() {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setPlaying(false);
    return next;
  }
  function openEvent(index: number) {
    setSelected(index);
    setPage("event");
  }
  function reportError(problem: unknown) {
    return problem instanceof Error
      ? problem.message
      : "處理暫時無法完成，請稍後重試。";
  }
  async function pollExperiment(initial: Experiment, signal: AbortSignal) {
    let next = initial;
    const deadline = Date.now() + 10 * 60 * 1000;
    while (next.status === "PENDING" || next.status === "RUNNING") {
      if (Date.now() > deadline)
        throw new Error("模擬仍在處理中，稍後可按「查詢模擬結果」接續查詢。");
      setExperiment(next);
      setPhase(next.status === "PENDING" ? "pending" : "running");
      await pause(1500, signal);
      next = await getExperiment(next.id, signal);
    }
    setExperiment(next);
    if (next.status === "FAILED")
      throw new Error(next.error || "模擬執行失敗，請確認活動資料後重試。");
    if (!next.result) throw new Error("模擬已結束但尚無結果，請重新查詢。");
  }
  async function simulate(
    data: KnowledgeResponse,
    additions: Assumption[],
    signal: AbortSignal,
  ) {
    setSimulationError("");
    setIssues([]);
    setPhase("compile");
    try {
      const compiled = await compileKnowledge(data.markdown, additions, signal);
      setCompilation(compiled);
      const task = await createExperiment(compiled.ir, signal);
      setExperiment(task);
      await pollExperiment(task, signal);
    } catch (problem) {
      if (signal.aborted) throw problem;
      if (
        problem instanceof ApiError &&
        problem.status === 422 &&
        problem.detail &&
        typeof problem.detail === "object" &&
        "issues" in problem.detail &&
        Array.isArray(problem.detail.issues)
      ) {
        setIssues(problem.detail.issues as CompilationIssue[]);
        setSimulationError("有些活動資訊需要確認，補齊後就能計算模擬時程。");
      } else setSimulationError(reportError(problem));
    }
  }
  async function upload() {
    if (!file || busy) return;
    if (
      file.size === 0 ||
      file.size > 20 * 1024 * 1024 ||
      !/\.(pdf|docx|xlsx|csv|md|txt)$/i.test(file.name)
    ) {
      setError("請選擇 20 MB 以內的 PDF、Word、Excel、CSV 或文字企劃。");
      return;
    }
    const operation = startOperation();
    setError("");
    setAiError("");
    setSimulationError("");
    setKnowledge(null);
    setAnalysis(null);
    setCompilation(null);
    setExperiment(null);
    setIssues([]);
    setAssumptions({});
    setConfirmedAssumptions([]);
    setSimulated(false);
    setPage("overview");
    setSelected(0);
    setPhase("knowledge");
    try {
      const data = await buildKnowledge(file, operation.signal);
      if (!data.knowledge_base || !Array.isArray(data.knowledge_base.timeline))
        throw new Error("後端沒有回傳活動流程，請確認企劃包含時程。");
      setKnowledge(data);
      setMinute(timelineOrigin(data.knowledge_base));
      setPhase("insights");
      try {
        setAnalysis(await analyzeKnowledge(data, operation.signal));
      } catch (problem) {
        if (operation.signal.aborted) throw problem;
        setAiError(reportError(problem));
      }
      await simulate(data, [], operation.signal);
    } catch (problem) {
      if (!operation.signal.aborted) setError(reportError(problem));
    } finally {
      if (controller.current === operation) setPhase("idle");
    }
  }
  async function retryAI() {
    if (!knowledge || busy) return;
    const operation = startOperation();
    setAiError("");
    setPhase("insights");
    try {
      setAnalysis(await analyzeKnowledge(knowledge, operation.signal));
    } catch (problem) {
      if (!operation.signal.aborted) setAiError(reportError(problem));
    } finally {
      if (controller.current === operation) setPhase("idle");
    }
  }
  async function retrySimulation() {
    if (!knowledge || busy) return;
    const operation = startOperation();
    try {
      const additions = issues.map((issue) => {
        const answer = assumptions[issue.field_path];
        if (!answer?.reason.trim())
          throw new Error(
            `請補上「${issueTitle(issue.field_path)}」的確認依據。`,
          );
        return {
          field_path: issue.field_path,
          value: assumptionValue(issue.field_path, answer.value),
          rationale: answer.reason.trim(),
        };
      });
      const merged = new Map(
        confirmedAssumptions.map((item) => [item.field_path, item]),
      );
      additions.forEach((item) => merged.set(item.field_path, item));
      const confirmed = [...merged.values()];
      setConfirmedAssumptions(confirmed);
      setExperiment(null);
      setSimulated(false);
      await simulate(knowledge, confirmed, operation.signal);
    } catch (problem) {
      if (!operation.signal.aborted) setSimulationError(reportError(problem));
    } finally {
      if (controller.current === operation) setPhase("idle");
    }
  }
  async function refreshExperiment() {
    if (!experiment || busy) return;
    const operation = startOperation();
    setSimulationError("");
    setPhase("pending");
    try {
      await pollExperiment(
        await getExperiment(experiment.id, operation.signal),
        operation.signal,
      );
    } catch (problem) {
      if (!operation.signal.aborted) setSimulationError(reportError(problem));
    } finally {
      if (controller.current === operation) setPhase("idle");
    }
  }
  function cancel() {
    controller.current?.abort();
    setPhase("idle");
    setError("已停止等待。已送出的後端任務可能仍在處理，可接續查詢模擬結果。");
  }
  const eventResult =
    selectedEvent && compilation && result
      ? matchedActivity(selectedEvent, compilation)
      : null;

  return (
    <div className="app-shell">
      <header className="appbar">
        <a className="brand" href="/">
          Plan2Sim<span>活動規劃與風險分析</span>
        </a>
        <span className="header-note">讓企劃成為看得懂的行動安排</span>
      </header>
      <main>
        <section className="upload-section">
          <div>
            <p className="eyebrow">從你的活動企劃開始</p>
            <h1>上傳企劃，先看見現場的可能。</h1>
            <p className="lead">
              AI
              幫你整理活動種類與流程，逐項找出所需資源、可能風險與延誤，再用模擬確認時程。
            </p>
          </div>
          <div className="upload-card">
            <label className="file-label" htmlFor="plan-file">
              <span className="upload-symbol" aria-hidden="true">
                ＋
              </span>
              <strong>{file ? file.name : "選擇活動企劃書"}</strong>
              <span>PDF、Word、Excel、CSV、Markdown、TXT · 最大 20 MB</span>
            </label>
            <input
              id="plan-file"
              type="file"
              accept=".pdf,.docx,.xlsx,.csv,.md,.txt"
              disabled={busy}
              onChange={(event) => {
                setFile(event.target.files?.[0] || null);
                setError("");
              }}
            />
            <button
              className="primary upload-action"
              disabled={!file || busy}
              onClick={upload}
            >
              {knowledge ? "分析新的企劃" : "開始分析活動"}
            </button>
          </div>
        </section>
        {busy && (
          <section className="processing" role="status">
            <span className="spinner" aria-hidden="true" />
            <div>
              <strong>{phaseLabels[phase]}</strong>
              <p>AI 模型啟動與逐項分析可能需要數分鐘，完成的資料會先顯示。</p>
            </div>
            <button onClick={cancel}>停止等待</button>
          </section>
        )}
        {error && (
          <div className="message warning" role="alert">
            {error}
          </div>
        )}
        {!knowledge && !busy && (
          <section className="empty-guide">
            <h2>從整份企劃，到每個事件的準備</h2>
            <div className="guide-grid">
              <article>
                <span className="guide-icon" aria-hidden="true">
                  ▤
                </span>
                <h3>先讀懂活動</h3>
                <p>自動整理時間、人數、活動類別、場地與負責分工。</p>
              </article>
              <article>
                <span className="guide-icon" aria-hidden="true">
                  ◇
                </span>
                <h3>看見每一段風險</h3>
                <p>把活動拆成事件，查看資源需求、突發狀況與應對建議。</p>
              </article>
              <article>
                <span className="guide-icon" aria-hidden="true">
                  ◷
                </span>
                <h3>提前掌握延誤</h3>
                <p>區分 AI 風險估算與模擬結果，沿著時間理解影響。</p>
              </article>
            </div>
          </section>
        )}
        {knowledge && kb && (
          <>
            <section className="activity-heading">
              <div>
                <p className="eyebrow">
                  {analysis ? "AI 已整理你的活動" : "企劃內容已整理"}
                </p>
                <h2>{kb.title}</h2>
                <p className="file-source">
                  來源 · {knowledge.source.file_name}
                </p>
              </div>
              <span className="tag">
                {analysis?.category ||
                  (phase === "insights" ? "活動類別分析中" : "活動類別待分析")}
              </span>
            </section>
            <div className="facts-grid">
              <div>
                <span>活動日期與時間</span>
                <strong>
                  <Fact item={field(kb.overview, "Event Date", "活動日期")} />
                </strong>
                <small>
                  {kb.timeline[0]?.start || "開始待確認"}–
                  {kb.timeline.at(-1)?.end ||
                    `${kb.timeline.at(-1)?.start || ""} 起，結束待確認`}
                </small>
              </div>
              <div>
                <span>參加人數</span>
                <strong>
                  <Fact
                    item={field(
                      kb.overview,
                      "Expected Participants",
                      "預計參加人數",
                    )}
                  />
                </strong>
                <small>以企劃的對象與人數為準</small>
              </div>
              <div>
                <span>活動流程</span>
                <strong>{kb.timeline.length} 項事件</strong>
                <small>
                  {analysis
                    ? `${allRisks.length} 項 AI 風險提醒`
                    : "風險分析尚未完成"}
                </small>
              </div>
            </div>
            {aiError && (
              <div className="message warning" role="alert">
                <div>
                  <strong>AI 風險分析尚未完成</strong>
                  <p>{aiError}</p>
                </div>
                <button disabled={busy} onClick={retryAI}>
                  重試 AI 分析
                </button>
              </div>
            )}
            <nav className="tabs" aria-label="活動頁面">
              {(
                [
                  ["overview", "活動總整理"],
                  ["flow", "當日流程與時程"],
                  ["risks", "風險與應對"],
                ] as const
              ).map(([name, title]) => (
                <button
                  key={name}
                  aria-pressed={
                    page === name || (page === "event" && name === "flow")
                  }
                  onClick={() => setPage(name)}
                >
                  {title}
                </button>
              ))}
            </nav>
            {page === "overview" && (
              <>
                <div className="two-column">
                  <section className="panel">
                    <div className="section-heading">
                      <h3>這個活動在做什麼？</h3>
                      <span className="tag">
                        {analysis ? "AI 整理" : "企劃目標"}
                      </span>
                    </div>
                    <p className="summary">
                      {analysis?.summary ||
                        fact(
                          field(
                            kb.overview,
                            "Event Objectives",
                            "活動宗旨或目標",
                          ),
                        )}
                    </p>
                    {analysis && (
                      <p className="muted category-reason">
                        分類依據 · {analysis.category_reason}
                      </p>
                    )}
                    <div className="agenda-preview">
                      {kb.timeline.slice(0, 4).map((event, index) => (
                        <button key={index} onClick={() => openEvent(index)}>
                          <time>{event.start || "時間待確認"}</time>
                          <strong>{event.activity}</strong>
                          <span>查看事件</span>
                        </button>
                      ))}
                    </div>
                    <button className="primary" onClick={() => setPage("flow")}>
                      查看完整活動流程
                    </button>
                  </section>
                  <section className="panel">
                    <h3>活動詳情與分工</h3>
                    <dl className="metadata">
                      <div>
                        <dt>主辦人／單位</dt>
                        <dd>
                          {analysis?.organizer ||
                            fact(
                              field(
                                kb.overview,
                                "Organizer",
                                "主辦單位",
                                "主辦人",
                              ),
                            )}
                        </dd>
                      </div>
                      <div>
                        <dt>總召／統籌</dt>
                        <dd>
                          {analysis?.coordinator ||
                            fact(
                              field(
                                kb.human_resources,
                                "Event Coordinators",
                                "總召",
                                "統籌",
                              ),
                            )}
                        </dd>
                      </div>
                      <div>
                        <dt>主要場地</dt>
                        <dd>
                          <Fact
                            item={field(
                              kb.overview,
                              "Event Location",
                              "活動地點",
                            )}
                          />
                          {kb.venues.length > 0 && (
                            <small>
                              {kb.venues.map((venue) => venue.name).join("、")}
                            </small>
                          )}
                        </dd>
                      </div>
                      {kb.human_resources.map((item, index) => (
                        <div key={index}>
                          <dt>
                            {(
                              {
                                "Total Staff": "工作人員",
                                "Registration Staff": "報到人員",
                                "Event Coordinators": "統籌分工",
                              } as Record<string, string>
                            )[item.label] || item.label}
                          </dt>
                          <dd>
                            <Fact item={item} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                </div>
                {(kb.data_issues.length > 0 || kb.required_data.length > 0) && (
                  <section className="panel section-space">
                    <div className="section-heading">
                      <h3>活動前需要確認的事</h3>
                      <span className="tag warm">文件資料待確認</span>
                    </div>
                    <div className="check-grid">
                      {kb.data_issues.map((item, index) => (
                        <article key={`issue-${index}`}>
                          <h4>{item.description}</h4>
                          {item.pages.length > 0 && (
                            <p className="muted">
                              企劃第 {item.pages.join("、")} 頁
                            </p>
                          )}
                        </article>
                      ))}
                      {kb.required_data.map((item, index) => (
                        <article key={`required-${index}`}>
                          <h4>{item.item}</h4>
                          <p className="muted">
                            {item.purpose || "請活動負責人確認後補齊。"}
                          </p>
                        </article>
                      ))}
                    </div>
                  </section>
                )}
                {kb.contingency.length > 0 && (
                  <section className="panel section-space">
                    <h3>企劃中的應變安排</h3>
                    <dl className="metadata">
                      {kb.contingency.map((item, index) => (
                        <div key={index}>
                          <dt>
                            {(
                              {
                                "Emergency Contact": "緊急聯絡",
                                "Alternative Venue": "備用場地",
                                "Backup Equipment": "備用器材",
                                "Alternative Schedule": "備用時程",
                                "Emergency Procedures": "緊急應變",
                              } as Record<string, string>
                            )[item.label] || item.label}
                          </dt>
                          <dd>
                            <Fact item={item} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                )}
              </>
            )}
            {page === "flow" && (
              <>
                <section className="panel player">
                  <div className="section-heading">
                    <div>
                      <h3>跟著時間，看看活動如何進行</h3>
                      <p className="muted">
                        {simulated
                          ? "依已完成模擬的開始與結束事件重播；無法配對者會標示。"
                          : "依企劃原訂流程預覽。"}
                      </p>
                    </div>
                    <strong className="clock">{clock(minute)}</strong>
                  </div>
                  <div className="controls">
                    <button
                      className="primary"
                      disabled={
                        !timedEvents.length || lastMinute <= firstMinute
                      }
                      onClick={() => {
                        if (minute >= lastMinute) setMinute(firstMinute);
                        setPlaying(!playing);
                      }}
                    >
                      {playing ? "暫停流程" : "播放活動流程"}
                    </button>
                    <button
                      onClick={() => {
                        setPlaying(false);
                        setMinute(firstMinute);
                      }}
                    >
                      回到開始
                    </button>
                    <label>
                      播放速度
                      <select
                        value={speed}
                        onChange={(event) =>
                          setSpeed(Number(event.target.value))
                        }
                      >
                        <option value={5}>每秒 10 分鐘</option>
                        <option value={15}>每秒 30 分鐘</option>
                        <option value={30}>每秒 60 分鐘</option>
                      </select>
                    </label>
                    {result && (
                      <label>
                        時程來源
                        <select
                          value={simulated ? "simulation" : "plan"}
                          onChange={(event) => {
                            setPlaying(false);
                            setSimulated(event.target.value === "simulation");
                            setMinute(firstMinute);
                          }}
                        >
                          <option value="plan">企劃原訂時程</option>
                          <option value="simulation">後端模擬結果</option>
                        </select>
                      </label>
                    )}
                  </div>
                  <label className="time-range">
                    <span>{clock(firstMinute)}</span>
                    <span>{clock(lastMinute)}</span>
                    <input
                      aria-label="活動時間"
                      type="range"
                      min={firstMinute}
                      max={lastMinute}
                      value={Math.min(minute, lastMinute)}
                      disabled={lastMinute <= firstMinute}
                      onChange={(event) => {
                        setPlaying(false);
                        setMinute(Number(event.target.value));
                      }}
                    />
                  </label>
                </section>
                <div className="flow-layout section-space">
                  <section className="panel">
                    <h3>整天會有哪些事件？</h3>
                    <div className="event-list">
                      {kb.timeline.map((event, index) => (
                        <article
                          key={index}
                          className={`event-row ${current === index ? "current" : ""}`}
                        >
                          <time>
                            {event.start || "待補"}
                            <small>
                              {event.end ? `– ${event.end}` : "結束待補"}
                            </small>
                          </time>
                          <div>
                            <button onClick={() => openEvent(index)}>
                              {event.activity}
                            </button>
                            <p>
                              {event.venue ||
                                event.location_detail ||
                                "場地待確認"}
                            </p>
                            <small>
                              {simulated && !times[index].matched
                                ? "尚無對應模擬紀錄，顯示原訂時間"
                                : `${current === index ? "目前進行 · " : ""}${simulated && times[index].start !== null ? `模擬 ${clock(times[index].start!)}` : ""}`}
                            </small>
                          </div>
                          <button
                            className="text-button"
                            onClick={() => openEvent(index)}
                          >
                            詳情
                          </button>
                        </article>
                      ))}
                    </div>
                  </section>
                  <aside className="panel current-event">
                    <span className="tag">目前進行到</span>
                    <h3>{kb.timeline[current]?.activity || "流程尚待整理"}</h3>
                    <p className="muted">
                      {kb.timeline[current]?.start || "時間待確認"} ·{" "}
                      {kb.timeline[current]?.venue || "場地待確認"}
                    </p>
                    <p>
                      {analysis?.events.find(
                        (event) => event.timeline_index === current,
                      )?.description || "選擇事件，查看企劃中的人員與安排。"}
                    </p>
                    <h4>這一段先注意</h4>
                    <p>
                      {analysis?.events.find(
                        (event) => event.timeline_index === current,
                      )?.risks[0]?.title || "AI 風險分析尚未完成。"}
                    </p>
                    <button
                      className="primary"
                      onClick={() => openEvent(current)}
                    >
                      查看這個事件
                    </button>
                  </aside>
                </div>
              </>
            )}
            {page === "risks" && (
              <section>
                <div className="section-heading">
                  <div>
                    <h3>全活動風險與應對總整理</h3>
                    <p className="muted">
                      AI
                      延誤區間是指定狀況下的估算，不能直接加總為全活動總延誤。
                    </p>
                  </div>
                  <span className="tag">AI 分析</span>
                </div>
                {!analysis ? (
                  <div className="panel">
                    <p>風險分析尚未完成。</p>
                    <button disabled={busy} onClick={retryAI}>
                      進行 AI 分析
                    </button>
                  </div>
                ) : (
                  <div className="risk-list">
                    {allRisks.map(({ risk, index }, riskIndex) => (
                      <div className="panel" key={riskIndex}>
                        <button
                          className="event-reference"
                          onClick={() => openEvent(index)}
                        >
                          {kb.timeline[index]?.start} ·{" "}
                          {kb.timeline[index]?.activity}
                        </button>
                        <RiskCard risk={risk} />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
            {page === "event" && selectedEvent && (
              <>
                <button
                  className="text-button back"
                  onClick={() => setPage("flow")}
                >
                  返回活動流程
                </button>
                <div className="event-heading">
                  <div>
                    <p className="eyebrow">
                      活動事件 · {selected + 1} ／ {kb.timeline.length}
                    </p>
                    <h3 ref={detailHeading} tabIndex={-1}>
                      {selectedEvent.activity}
                    </h3>
                    <p>
                      {selectedEvent.start || "開始時間待確認"}
                      {selectedEvent.end
                        ? `–${selectedEvent.end}`
                        : " · 結束時間待補"}
                    </p>
                  </div>
                  {selectedEvent.pages?.length > 0 && (
                    <span className="muted">
                      企劃第 {selectedEvent.pages.join("、")} 頁
                    </span>
                  )}
                </div>
                <section className="panel">
                  <h4>這個事件要完成什麼？</h4>
                  <p className="event-description">
                    {insight?.description || "AI 尚未完成這一段的內容整理。"}
                  </p>
                  <div className="event-meta">
                    <span>
                      場地 ·{" "}
                      {selectedEvent.venue ||
                        selectedEvent.location_detail ||
                        "待確認"}
                    </span>
                    <span>負責 · {selectedEvent.responsible || "待確認"}</span>
                  </div>
                  {selectedEvent.status !== "confirmed" && (
                    <p className="muted">
                      這項流程仍有推算或待查證資訊，請核對企劃原文。
                    </p>
                  )}
                </section>
                <div className="two-column section-space">
                  <section className="panel">
                    <h4>需要準備哪些資源？</h4>
                    {insight ? (
                      insight.resources.length ? (
                        insight.resources.map((resource, index) => (
                          <div className="resource-row" key={index}>
                            <div>
                              <strong>{resource.name}</strong>
                              <small>
                                {resource.source === "suggested"
                                  ? "AI 建議補充"
                                  : "AI 依企劃整理"}
                              </small>
                            </div>
                            <span>{resource.quantity || "數量待確認"}</span>
                          </div>
                        ))
                      ) : (
                        <p className="muted">這一段尚無明確的資源清單。</p>
                      )
                    ) : (
                      <p className="muted">待 AI 逐事件分析完成後顯示。</p>
                    )}
                  </section>
                  <section className="panel">
                    <h4>時程會受到什麼影響？</h4>
                    <p className="muted">AI 估算與模擬計算分別呈現。</p>
                    <div className="timing-result">
                      <span>後端模擬的開始延誤</span>
                      <strong>
                        {eventResult && result
                          ? `${number(result.delays_min[eventResult.id] || 0)} 分鐘`
                          : "尚無結果"}
                      </strong>
                      <small>
                        {eventResult && result
                          ? "依活動依賴與資源容量計算"
                          : "完成資料確認與後端模擬後顯示"}
                      </small>
                    </div>
                    {insight?.risks.length ? (
                      <p className="muted">
                        可能突發狀況的延誤區間與估算依據，列在下方各項風險。
                      </p>
                    ) : null}
                  </section>
                </div>
                <section className="panel section-space">
                  <div className="section-heading">
                    <div>
                      <h4>可能發生什麼？可以怎麼處理？</h4>
                      <p className="muted">
                        AI 依這份企劃推估的風險，請活動負責人確認。
                      </p>
                    </div>
                    <span className="tag">AI 風險分析</span>
                  </div>
                  {insight ? (
                    insight.risks.map((risk, index) => (
                      <RiskCard key={index} risk={risk} />
                    ))
                  ) : (
                    <p>分析尚未完成，可重試 AI 分析。</p>
                  )}
                </section>
                <div className="event-navigation">
                  <button
                    disabled={selected === 0}
                    onClick={() => openEvent(selected - 1)}
                  >
                    上一個事件
                  </button>
                  <button
                    className="primary"
                    disabled={selected === kb.timeline.length - 1}
                    onClick={() => openEvent(selected + 1)}
                  >
                    下一個事件
                  </button>
                </div>
              </>
            )}
            <section className="panel section-space simulation-panel">
              <div className="section-heading">
                <div>
                  <h3>活動時程模擬</h3>
                  <p className="muted">
                    確認缺漏資料後，由後端計算活動順序與資源造成的延誤。
                  </p>
                </div>
                <span className="tag">
                  {experiment?.status === "DONE"
                    ? "模擬已完成"
                    : experiment?.status === "FAILED"
                      ? "模擬失敗"
                      : busy
                        ? "處理中"
                        : "等待資料確認"}
                </span>
              </div>
              {simulationError && (
                <p className="simulation-error" role="alert">
                  {simulationError}
                </p>
              )}
              {issues.length > 0 && (
                <>
                  <p className="muted">
                    請填入確認後的資料與依據；場地容量代表同時可進行幾項活動。
                  </p>
                  <div className="assumptions">
                    {issues.map((issue, index) => (
                      <div
                        className="assumption-row"
                        key={`${issue.field_path}-${index}`}
                      >
                        <h4>{issueTitle(issue.field_path)}</h4>
                        <p className="muted">{issue.message}</p>
                        <div className="assumption-fields">
                          <label>
                            確認後的內容
                            <input
                              disabled={busy}
                              value={assumptions[issue.field_path]?.value || ""}
                              onChange={(event) =>
                                setAssumptions((previous) => ({
                                  ...previous,
                                  [issue.field_path]: {
                                    value: event.target.value,
                                    reason:
                                      previous[issue.field_path]?.reason || "",
                                  },
                                }))
                              }
                            />
                          </label>
                          <label>
                            資料來源／確認依據
                            <input
                              disabled={busy}
                              placeholder="例如：場地組確認"
                              value={
                                assumptions[issue.field_path]?.reason || ""
                              }
                              onChange={(event) =>
                                setAssumptions((previous) => ({
                                  ...previous,
                                  [issue.field_path]: {
                                    value:
                                      previous[issue.field_path]?.value || "",
                                    reason: event.target.value,
                                  },
                                }))
                              }
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {result && (
                <div className="simulation-stats">
                  <div>
                    <span>完成活動</span>
                    <strong>
                      {result.completed_activities} ／ {result.total_activities}
                    </strong>
                  </div>
                  <div>
                    <span>從活動起點到完成</span>
                    <strong>{number(result.makespan_min)} 分鐘</strong>
                  </div>
                  <div>
                    <span>最大開始延誤</span>
                    <strong>
                      {number(Math.max(0, ...Object.values(result.delays_min)))}{" "}
                      分鐘
                    </strong>
                  </div>
                </div>
              )}
              {compilation && compilation.needs_review.length > 0 && (
                <details>
                  <summary>
                    查看模擬使用的推算與確認資料（
                    {compilation.needs_review.length} 項）
                  </summary>
                  <ul>
                    {compilation.needs_review.map((item, index) => (
                      <li key={index}>
                        {issueTitle(item.field_path)} · {String(item.value)}
                        {item.rationale
                          ? ` · ${item.rationale}`
                          : " · 由文件推算，需確認"}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {experiment && !result && (
                <button disabled={busy} onClick={refreshExperiment}>
                  查詢模擬結果
                </button>
              )}
              {(!result || issues.length > 0) && (
                <button disabled={busy} onClick={retrySimulation}>
                  {issues.length ? "確認資料並計算時程" : "重新計算模擬時程"}
                </button>
              )}
            </section>
          </>
        )}
        <footer>
          活動事實依企劃來源整理，AI
          建議與延誤推估需由負責人確認；模擬結果僅在模型與設定條件下成立。
        </footer>
      </main>
    </div>
  );
}
