"use client";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  analyzeKnowledge,
  buildKnowledge,
  compileKnowledge,
  createAgentRun,
  createExperiment,
  getAgentRun,
  getExperiment,
  waitText,
} from "../lib/api";
import {
  assumptionValue,
  clock,
  clockMinutes,
  eventTiming,
  fact,
  field,
  participantCount,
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
  AgentKind,
  Item,
  KnowledgeResponse,
  SourceStatus,
  AgentRun,
  AgentRunResult,
  EventModel,
  PlanFixture,
  PopulationPreset,
  StudyRisk,
} from "../lib/types";
import { JobTimeoutError, pollJob } from "../lib/jobs";
import { POPULATION_PRESETS } from "../lib/types";
import { AgentProfilesPanel } from "./agent-profiles-panel";
import { AgentRunPanel } from "./agent-run-panel";
import { StudyPanel, StudyRiskCard, riskScore } from "./study-panel";

type Phase =
  | "idle"
  | "knowledge"
  | "insights"
  | "compile"
  | "pending"
  | "running"
  | "agents";
type Page =
  | "overview"
  | "flow"
  | "risks"
  | "agents"
  | "profiles"
  | "event"
  | "delays";
const phaseLabels: Record<Phase, string> = {
  idle: "",
  knowledge: "AI 正在閱讀企劃，整理時間、場地與人員",
  insights: "AI 正在辨識活動類型，逐項分析風險與可能延誤",
  compile: "正在確認活動資訊並準備模擬",
  pending: "模擬已排入佇列，等待執行",
  running: "正在依活動時程與資源計算延誤",
  agents: "正在模擬每位參加者與工作人員的行為（排隊、等候、提早離開）",
};
const leaveReasonLabels: Record<string, string> = {
  agenda_finished: "參加到最後",
  schedule_done: "行程結束",
  shift_over: "工作人員下班",
  low_willingness: "參與意願低，提早離開",
  impatient_leave: "等候太久而離開",
  required_closed: "錯過必要活動（例如報到）而離開",
};
const EARLY_LEAVE = ["low_willingness", "impatient_leave", "required_closed"];
function agentSummary(run: AgentRunResult, model: EventModel) {
  const participants = model.agents
    .filter((agent) => agent.role === "participant")
    .reduce((sum, agent) => sum + agent.count, 0);
  const early = EARLY_LEAVE.reduce(
    (sum, key) => sum + (run.leave_reasons[key] ?? 0),
    0,
  );
  // Only service desks (e.g. check-in) have a real queue; for sessions the
  // count is people waiting at the door before the start.
  const queue = Object.entries(run.activity_stats)
    .filter(([, stats]) => stats.kind === "service")
    .sort((a, b) => b[1].max_queue - a[1].max_queue)[0];
  const lowest = Object.entries(run.completed).sort((a, b) => a[1] - b[1])[0];
  return { participants, early, stayed: participants - early, queue, lowest };
}
// Camps keep students for the whole day; other events default to the general
// conference population. The user can switch presets after the run.
function guessPopulation(title: string): PopulationPreset {
  return /營/.test(title) ? "camp" : "conference";
}
const number = (value: number) =>
  new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 1 }).format(value);
function delayText(risk: AIRisk) {
  return risk.delay_min === null || risk.delay_max === null
    ? "延誤時間尚無法估計"
    : risk.delay_min === risk.delay_max
      ? `可能延誤 ${number(risk.delay_min)} 分鐘`
      : `可能延誤 ${number(risk.delay_min)}–${number(risk.delay_max)} 分鐘`;
}
function SourceLabel({ status }: { status?: SourceStatus }) {
  if (status === "inferred")
    return <small className="source-label">文件推算</small>;
  if (status === "unverified")
    return <small className="source-label">原文待查證</small>;
  return null;
}
function Fact({ item }: { item?: Item }) {
  return (
    <>
      {fact(item)}
      {item?.value && item.status === "inferred" && (
        <SourceLabel status="inferred" />
      )}
      {item?.status === "unverified" && <SourceLabel status="unverified" />}
    </>
  );
}
const agentKindLabels: Record<AgentKind, string> = {
  participant: "參加者",
  staff: "工作人員",
  speaker: "講者",
  security: "保全",
  volunteer: "志工",
};
function RiskCard({ risk }: { risk: AIRisk }) {
  return (
    <article className="risk-card">
      <div className="risk-heading">
        <h4>{risk.title}</h4>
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
export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [knowledge, setKnowledge] = useState<KnowledgeResponse | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [compilation, setCompilation] = useState<Compilation | null>(null);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [agentRun, setAgentRun] = useState<AgentRun | null>(null);
  const [agentError, setAgentError] = useState("");
  const [population, setPopulation] = useState<PopulationPreset | null>(null);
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
  const [returnPage, setReturnPage] = useState<Page>("flow");
  const [riskView, setRiskView] = useState<"ai" | "study">("ai");
  const [step, setStep] = useState(0);
  const [flowDone, setFlowDone] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [runToken, setRunToken] = useState(0);
  const [speed, setSpeed] = useState(6);
  const [simulated, setSimulated] = useState(false);
  // 後端 knowledge 請求限制（429）要求的等待截止時間與剩餘秒數。
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [retryLeft, setRetryLeft] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const detailHeading = useRef<HTMLHeadingElement | null>(null);
  const tabsRef = useRef<HTMLElement | null>(null);
  const busy = phase !== "idle";
  const coolingDown = retryAt !== null && retryLeft > 0;
  const kb = knowledge?.knowledge_base;
  // 示範模式只用 Gemini 跑好的內容，不呼叫 AI（Qwen）。
  const noAI = !!knowledge?.fixture;
  // 示範模式各事件的風險來自已跑好的情境研究（依「頻率 × 平均延誤」排序）。
  const savedStudy = knowledge?.fixture?.results.study.result ?? null;
  const simRisksFor = (index: number): StudyRisk[] => {
    const event = kb?.timeline[index];
    const id = event && compilation ? matchedActivity(event, compilation)?.id : null;
    if (!savedStudy || !id) return [];
    return savedStudy.risks
      .filter((risk) => risk.activity_id === id)
      .sort((a, b) => riskScore(b) - riskScore(a));
  };
  const roles = kb?.roles ?? [];
  const downgraded = knowledge?.verification?.downgraded_to_unverified ?? [];
  const agentResult = agentRun?.status === "DONE" ? agentRun.result : null;
  // With an agent run, the timeline and delays come from the agents (queues and
  // early leavers change them); otherwise from the schedule-only engine run.
  const result =
    agentResult?.activities ??
    (experiment?.status === "DONE" ? experiment.result : null);
  const preset: PopulationPreset = population ?? guessPopulation(kb?.title ?? "");
  const times =
    kb?.timeline.map((event) =>
      eventTiming(event, kb, compilation, result, simulated),
    ) || [];
  // Events in the order they happen; events without a start time go last.
  const order = [
    ...times
      .map((time, index) => ({ ...time, index }))
      .filter((event) => event.start !== null)
      .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
      .map((event) => event.index),
    ...times.flatMap((time, index) => (time.start === null ? [index] : [])),
  ];
  const stepIndex = order[Math.min(step, order.length - 1)] ?? 0;
  const insightFor = (index: number) =>
    analysis?.events.find((event) => event.timeline_index === index);
  const timeLabel = (index: number) => {
    const event = kb?.timeline[index];
    const time = times[index];
    if (simulated && time?.matched && time.start !== null)
      return `${clock(time.start)}${time.end !== null ? `–${clock(time.end)}` : ""}`;
    if (!event?.start) return "時間待補";
    return `${event.start}${event.end ? `–${event.end}` : ""}`;
  };
  const activityIds = new Map(
    (kb?.timeline || []).map((event, index) => [
      matchedActivity(event, compilation)?.id,
      index,
    ]),
  );
  const origin = kb ? timelineOrigin(kb) : 0;
  const delayRows =
    result && compilation
      ? compilation.ir.activities
          .map((activity) => {
            const started = result.events.find(
              (item) =>
                item.activity_id === activity.id &&
                item.event_type === "ACTIVITY_STARTED",
            );
            return {
              activity,
              index: activityIds.get(activity.id),
              // null: the run ended before this activity started (no delay
              // recorded); shown as "not started", never as "on time".
              delay: result.delays_min[activity.id] ?? null,
              planned: origin + activity.planned_start_min,
              started: started ? origin + started.sim_time_min : null,
            };
          })
          .sort((a, b) => (b.delay ?? Infinity) - (a.delay ?? Infinity))
      : [];
  const delayed = delayRows.filter(
    (row): row is typeof row & { delay: number } => row.delay !== null,
  );
  const notStarted = delayRows.length - delayed.length;
  const maxDelay = Math.max(0, ...delayed.map((row) => row.delay));
  const activityName = (id: string) => {
    const index = activityIds.get(id);
    return index === undefined ? id : kb?.timeline[index]?.activity || id;
  };
  const selectedEvent = kb?.timeline[selected];
  const insight = analysis?.events.find(
    (event) => event.timeline_index === selected,
  );
  const allRisks =
    analysis?.events.flatMap((event) =>
      event.risks.map((risk) => ({ risk, index: event.timeline_index })),
    ) || [];

  useEffect(() => () => controller.current?.abort(), []);
  // Start the LLM GPU now so it is ready by the time a plan is uploaded.
  useEffect(() => {
    void fetch("/api/warmup", { method: "POST" }).catch(() => {});
  }, []);
  useEffect(() => {
    if (retryAt === null) return;
    const tick = () => {
      const left = Math.ceil((retryAt - Date.now()) / 1000);
      setRetryLeft(Math.max(0, left));
      if (left <= 0) setRetryAt(null);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  useEffect(() => {
    if (page !== "flow") setPlaying(false);
  }, [page]);
  useEffect(() => {
    if (page === "event") detailHeading.current?.focus();
  }, [page, selected]);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step >= order.length - 1) {
        setPlaying(false);
        setFlowDone(true);
      } else setStep(step + 1);
    }, speed * 1000);
    return () => clearTimeout(timer);
  }, [playing, step, speed, order.length, runToken]);

  function startOperation() {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setPlaying(false);
    return next;
  }
  function openEvent(index: number) {
    if (page !== "event") setReturnPage(page);
    setSelected(index);
    setPage("event");
  }
  function play(from = step) {
    setStep(from);
    setFlowDone(false);
    setRunToken((token) => token + 1);
    setPlaying(true);
  }
  function goToStep(next: number) {
    setPlaying(false);
    setFlowDone(false);
    setStep(Math.max(0, Math.min(next, order.length - 1)));
  }
  function showDelays() {
    setPage("delays");
    tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function reportError(problem: unknown) {
    return problem instanceof Error
      ? problem.message
      : "處理暫時無法完成，請稍後重試。";
  }
  async function pollExperiment(initial: Experiment, signal: AbortSignal) {
    let next: Experiment;
    try {
      next = await pollJob(initial, getExperiment, {
        signal,
        onUpdate: (job) => {
          setExperiment(job);
          if (job.status === "PENDING" || job.status === "RUNNING")
            setPhase(job.status === "PENDING" ? "pending" : "running");
        },
      });
    } catch (problem) {
      if (problem instanceof JobTimeoutError)
        throw new Error("模擬仍在處理中，稍後可按「查詢模擬結果」接續查詢。");
      throw problem;
    }
    if (next.status === "FAILED")
      throw new Error(next.error || "模擬執行失敗，請確認活動資料後重試。");
    if (!next.result) throw new Error("模擬已結束但尚無結果，請重新查詢。");
  }
  async function runAgents(
    model: EventModel,
    chosen: PopulationPreset,
    signal: AbortSignal,
    fixture: PlanFixture | undefined,
  ) {
    setAgentError("");
    setPhase("agents");
    try {
      // schedule "agents": queues and speaker overruns can push activities later.
      // 示範模式沿用預先產生 Agent 設定檔時的參數，模擬中的 Agent 才會和設定檔一致。
      const created = await createAgentRun(
        model,
        fixture
          ? { ...fixture.agent_params, population: chosen }
          : { population: chosen, schedule: "agents" },
        signal,
      );
      let run;
      try {
        run = await pollJob(created, getAgentRun, {
          signal,
          onUpdate: setAgentRun,
        });
      } catch (problem) {
        if (problem instanceof JobTimeoutError)
          throw new Error("參加者行為模擬仍在處理中，請稍後重新選擇參加者類型。");
        throw problem;
      }
      if (run.status === "FAILED")
        throw new Error(run.error || "參加者行為模擬失敗。");
    } catch (problem) {
      if (signal.aborted) throw problem;
      // The schedule-only result is still shown when the agent run fails.
      setAgentRun(null);
      setAgentError(reportError(problem));
    }
  }
  async function changePopulation(next: PopulationPreset) {
    setPopulation(next);
    if (!compilation || busy) return;
    const operation = startOperation();
    try {
      await runAgents(compilation.ir, next, operation.signal, knowledge?.fixture);
    } finally {
      if (controller.current === operation) setPhase("idle");
    }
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
      const chosen =
        population ??
        data.fixture?.agent_params.population ??
        guessPopulation(data.knowledge_base.title);
      setPopulation(chosen);
      await runAgents(compiled.ir, chosen, signal, data.fixture);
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
    if (!file || busy || coolingDown) return;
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
    setAgentRun(null);
    setAgentError("");
    setPopulation(null);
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
      setStep(0);
      setFlowDone(false);
      // 示範模式只用 Gemini 跑好的內容，不呼叫 AI（Qwen）分析；風險直接看模擬量化分析。
      if (data.fixture) setRiskView("study");
      else {
        setPhase("insights");
        try {
          setAnalysis(await analyzeKnowledge(data, operation.signal));
        } catch (problem) {
          if (operation.signal.aborted) throw problem;
          setAiError(reportError(problem));
        }
      }
      // 示範模式：補值用預先準備的假設（含依據），直接編譯。
      const preset = data.fixture?.assumptions ?? [];
      setConfirmedAssumptions(preset);
      await simulate(data, preset, operation.signal);
    } catch (problem) {
      if (operation.signal.aborted) return;
      if (
        problem instanceof ApiError &&
        problem.status === 429 &&
        problem.retryAfterSeconds
      )
        setRetryAt(Date.now() + problem.retryAfterSeconds * 1000);
      setError(reportError(problem));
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
      setAgentRun(null);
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
          Plan2Sim
        </a>
      </header>
      <main>
        <section className="upload-section">
          <div>
            <h1>Plan2Sim</h1>
            <p className="hero-subtitle">活動規劃與風險分析</p>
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
              disabled={!file || busy || coolingDown}
              onClick={upload}
            >
              {coolingDown
                ? `請 ${waitText(retryLeft)}後再試`
                : knowledge
                  ? "分析新的企劃"
                  : "開始分析活動"}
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
                <p>區分 AI 風險與模擬結果，沿著時間理解影響。</p>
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
              {!noAI && (
                <span className="tag">
                  {analysis?.category ||
                    (phase === "insights" ? "活動類別分析中" : "活動類別待分析")}
                </span>
              )}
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
                  <Fact item={participantCount(kb)} />
                </strong>
                <small>以企劃的對象與人數為準</small>
              </div>
              <div>
                <span>活動流程</span>
                <strong>{kb.timeline.length} 項事件</strong>
                <small>
                  {analysis
                    ? `${allRisks.length} 項 AI 風險提醒`
                    : savedStudy
                      ? `${savedStudy.risks.length} 項模擬延誤風險`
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
            <nav className="tabs" aria-label="活動頁面" ref={tabsRef}>
              {(
                [
                  ["overview", "活動總整理"],
                  ["flow", "當日流程與時程"],
                  ["risks", "風險與應對"],
                  ["agents", "Agent 現場模擬"],
                  ["profiles", "Agent 名單與設定檔"],
                ] as const
              ).map(([name, title]) => (
                <button
                  key={name}
                  aria-pressed={
                    page === name || (page === "event" && name === "flow")
                  }
                  onClick={() => {
                    setPage(name);
                    if (name === "flow" && page !== "flow" && order.length) play(0);
                  }}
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
                      {roles.map((role, index) => (
                        <div key={`role-${index}`}>
                          <dt>{role.role}</dt>
                          <dd>
                            {role.status === "unverified"
                              ? "待確認"
                              : `${number(role.count)} 人`}
                            <SourceLabel status={role.status} />
                            <small>
                              模擬角色：{agentKindLabels[role.kind] || role.kind}
                            </small>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                </div>
                {(kb.data_issues.length > 0 ||
                  kb.required_data.length > 0 ||
                  downgraded.length > 0) && (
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
                      {downgraded.map((item, index) => (
                        <article key={`unverified-${index}`}>
                          <h4>{item}</h4>
                          <p className="muted">
                            AI 整理的內容與原文對不上，請對照企劃確認。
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
                      <h3>跟著時間，一個一個看事件</h3>
                      <p className="muted">
                        {simulated
                          ? "依後端模擬的時間排序；無法配對者顯示原訂時間。"
                          : "依企劃原訂流程排序。播放完畢後會整理整天的事件。"}
                      </p>
                    </div>
                    <strong className="step-count">
                      {flowDone
                        ? "整天總整理"
                        : `第 ${Math.min(step + 1, order.length)} ／ ${order.length} 個事件`}
                    </strong>
                  </div>
                  <ol className="step-dots" aria-label="事件進度">
                    {order.map((index, position) => (
                      <li key={index}>
                        <button
                          aria-label={`跳到第 ${position + 1} 個事件：${kb.timeline[index]?.activity}`}
                          aria-current={!flowDone && position === step ? "step" : undefined}
                          className={flowDone || position < step ? "seen" : ""}
                          onClick={() => goToStep(position)}
                        />
                      </li>
                    ))}
                  </ol>
                  <div className="controls">
                    <button
                      className="primary"
                      disabled={!order.length}
                      onClick={() =>
                        playing ? setPlaying(false) : play(flowDone ? 0 : step)
                      }
                    >
                      {playing ? "暫停" : flowDone ? "重新播放" : "播放"}
                    </button>
                    <button
                      disabled={flowDone || step === 0}
                      onClick={() => goToStep(step - 1)}
                    >
                      上一個
                    </button>
                    <button
                      disabled={flowDone || step >= order.length - 1}
                      onClick={() => goToStep(step + 1)}
                    >
                      下一個
                    </button>
                    <button
                      disabled={flowDone || !order.length}
                      onClick={() => {
                        setPlaying(false);
                        setFlowDone(true);
                      }}
                    >
                      直接看整天整理
                    </button>
                    <label>
                      每個事件停留
                      <select
                        value={speed}
                        onChange={(event) => setSpeed(Number(event.target.value))}
                      >
                        <option value={4}>4 秒</option>
                        <option value={6}>6 秒</option>
                        <option value={10}>10 秒</option>
                      </select>
                    </label>
                    {result && (
                      <label>
                        時程來源
                        <select
                          value={simulated ? "simulation" : "plan"}
                          onChange={(event) => {
                            setSimulated(event.target.value === "simulation");
                            goToStep(0);
                          }}
                        >
                          <option value="plan">企劃原訂時程</option>
                          <option value="simulation">後端模擬結果</option>
                        </select>
                      </label>
                    )}
                  </div>
                </section>
                {!order.length ? (
                  <p className="panel section-space">企劃中沒有可播放的流程。</p>
                ) : !flowDone ? (
                  (() => {
                    const event = kb.timeline[stepIndex];
                    const info = insightFor(stepIndex);
                    return (
                      <article
                        className="panel stage section-space"
                        key={`stage-${stepIndex}`}
                        aria-live="polite"
                      >
                        <div className="stage-progress" aria-hidden="true">
                          <span
                            key={`${step}-${runToken}`}
                            style={{
                              animationDuration: `${speed}s`,
                              animationPlayState: playing ? "running" : "paused",
                            }}
                            className={playing ? "" : "idle"}
                          />
                        </div>
                        <time className="event-time-lg">{timeLabel(stepIndex)}</time>
                        <h3 className="event-name-lg">{event.activity}</h3>
                        <p className="muted">
                          場地 · {event.venue || event.location_detail || "待確認"}
                          {"　"}負責 · {event.responsible || "待確認"}
                        </p>
                        {!(noAI && !info) && (
                          <p className="stage-description">
                            {info?.description ||
                              (analysis
                                ? "AI 沒有整理這一段的內容。"
                                : "AI 分析完成後顯示這一段的內容。")}
                          </p>
                        )}
                        {noAI ? (
                          <>
                            <h4 className="stage-subhead">
                              模擬找出的延誤風險（{simRisksFor(stepIndex).length} 項）
                            </h4>
                            {simRisksFor(stepIndex).length ? (
                              <div className="risk-list stage-sim-risks">
                                {simRisksFor(stepIndex)
                                  .slice(0, 2)
                                  .map((risk, riskIndex) => (
                                    <StudyRiskCard key={riskIndex} risk={risk} inEvent />
                                  ))}
                              </div>
                            ) : (
                              <p className="muted">模擬中這個事件沒有明顯的延誤風險。</p>
                            )}
                          </>
                        ) : (
                          <>
                        <h4 className="stage-subhead">
                          可能風險與應對
                          {info ? `（${info.risks.length} 項）` : ""}
                        </h4>
                        {info?.risks.length ? (
                          <ul className="stage-risks">
                            {info.risks.map((risk, riskIndex) => (
                              <li
                                key={riskIndex}
                                style={{ animationDelay: `${0.35 + riskIndex * 0.3}s` }}
                              >
                                <div className="risk-heading">
                                  <strong>{risk.title}</strong>
                                  <span className="tag warm">{delayText(risk)}</span>
                                </div>
                                <p>
                                  <span>可能發生</span>
                                  {risk.trigger}
                                </p>
                                <p className="stage-response">
                                  <span>應對</span>
                                  {risk.mitigation}
                                </p>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="muted">
                            {analysis
                              ? "AI 未列出這個事件的風險。"
                              : "AI 風險分析尚未完成。"}
                          </p>
                        )}
                          </>
                        )}
                        <button
                          className="stage-detail"
                          onClick={() => {
                            setPlaying(false);
                            openEvent(stepIndex);
                          }}
                        >
                          查看事件詳情
                        </button>
                      </article>
                    );
                  })()
                ) : (
                  <section className="panel day-summary section-space">
                    <div className="section-heading">
                      <div>
                        <h3>整天事件總整理</h3>
                        <p className="muted">
                          共 {order.length} 個事件
                          {analysis ? `、${allRisks.length} 項 AI 風險提醒` : ""}。
                          點「事件詳情」查看資源、延誤與完整風險。
                        </p>
                      </div>
                    </div>
                    <ol className="day-list">
                      {order.map((index) => {
                        const event = kb.timeline[index];
                        const info = insightFor(index);
                        const activity = matchedActivity(event, compilation);
                        const delay =
                          result && activity
                            ? (result.delays_min[activity.id] ?? null)
                            : undefined;
                        return (
                          <li key={index}>
                            <time className="event-time-lg">{timeLabel(index)}</time>
                            <div className="day-item">
                              <h4 className="event-name-lg">{event.activity}</h4>
                              <p className="muted">
                                {event.venue || event.location_detail || "場地待確認"}
                              </p>
                              <div className="day-tags">
                                <span className="tag warm">
                                  {noAI
                                    ? `${simRisksFor(index).length} 項模擬風險`
                                    : info
                                      ? `${info.risks.length} 項風險`
                                      : "風險待分析"}
                                </span>
                                {delay !== undefined && (
                                  <span className="tag">
                                    {delay === null
                                      ? "模擬未開始"
                                      : delay > 0
                                        ? `模擬延誤 ${number(delay)} 分鐘`
                                        : noAI
                                          ? "照原訂時長準時開始"
                                          : "模擬準時開始"}
                                  </span>
                                )}
                              </div>
                              {info?.risks[0] && (
                                <p className="day-risk">
                                  最需注意：{info.risks[0].title}
                                </p>
                              )}
                              {noAI && simRisksFor(index)[0] && (
                                <p className="day-risk">
                                  最需注意：{Math.round(simRisksFor(index)[0].frequency * 100)}%
                                  的模擬延誤，平均 {number(simRisksFor(index)[0].mean_delay_min)} 分鐘
                                </p>
                              )}
                            </div>
                            <button onClick={() => openEvent(index)}>事件詳情</button>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                )}
              </>
            )}
            {page === "risks" && !noAI && (
              <nav className="tabs sub-tabs" aria-label="風險來源">
                <button
                  aria-pressed={riskView === "ai"}
                  onClick={() => setRiskView("ai")}
                >
                  AI 定性分析
                </button>
                <button
                  aria-pressed={riskView === "study"}
                  onClick={() => setRiskView("study")}
                >
                  模擬量化分析
                </button>
              </nav>
            )}
            {/* 兩個模擬面板一直掛載，切換分頁時保留執行中的工作與結果。 */}
            <div hidden={!(page === "risks" && riskView === "study")}>
              <StudyPanel
                key={compilation?.model_hash || "none"}
                model={compilation?.ir ?? null}
                saved={knowledge?.fixture?.results.study ?? null}
              />
            </div>
            <div hidden={page !== "agents"}>
              <AgentRunPanel
                key={compilation?.model_hash || "none"}
                model={compilation?.ir ?? null}
                eventName={kb.title}
                preset={knowledge.fixture?.agent_params ?? null}
                initialRun={agentRun}
              />
            </div>
            {page === "profiles" && (
              <AgentProfilesPanel
                fixture={knowledge.fixture ?? null}
                run={agentRun}
              />
            )}
            {page === "risks" && riskView === "ai" && !noAI && (
              <section>
                <div className="section-heading">
                  <div>
                    <h3>各事件的風險與應對</h3>
                    <p className="muted">
                      依活動時間排序，同一個事件的風險放在一起。AI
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
                    {order.map((index) => {
                      const info = insightFor(index);
                      const event = kb.timeline[index];
                      return (
                        <section className="panel risk-group" key={index}>
                          <header className="risk-group-head">
                            <div>
                              <time className="event-time-lg">{timeLabel(index)}</time>
                              <h3 className="event-name-lg">{event.activity}</h3>
                              <p className="muted">
                                {event.venue || event.location_detail || "場地待確認"} ·{" "}
                                {info ? `${info.risks.length} 項風險` : "尚無分析"}
                              </p>
                            </div>
                            <button onClick={() => openEvent(index)}>事件詳情</button>
                          </header>
                          {info?.risks.length ? (
                            info.risks.map((risk, riskIndex) => (
                              <RiskCard key={riskIndex} risk={risk} />
                            ))
                          ) : (
                            <p className="muted">AI 未列出這個事件的風險。</p>
                          )}
                        </section>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
            {page === "delays" && result && (
              <section>
                <button className="text-button back" onClick={() => setPage("flow")}>
                  返回活動流程
                </button>
                <div className="section-heading">
                  <div>
                    <h3>延誤詳情</h3>
                    <p className="muted">
                      延誤＝模擬開始時間減去原訂開始時間，由後端依活動先後順序與場地容量計算
                      {noAI ? "。" : "；與 AI 風險的延誤估算不同。"}
                    </p>
                  </div>
                  <span className="tag">後端模擬</span>
                </div>
                <div className="delay-hero panel">
                  <span>最大開始延誤</span>
                  <strong>{number(maxDelay)} 分鐘</strong>
                  <p className="muted">
                    {maxDelay > 0
                      ? `發生在「${activityName(delayed.find((row) => row.delay === maxDelay)!.activity.id)}」。`
                      : notStarted
                        ? "已開始的事件都依原訂時間開始。"
                        : "所有事件都依原訂時間開始。"}
                    {" "}共 {delayed.filter((row) => row.delay > 0).length} ／{" "}
                    {delayRows.length} 個事件延後開始
                    {notStarted ? `，${notStarted} 個事件在模擬結束前未開始` : ""}。
                  </p>
                </div>
                <ol className="delay-list panel section-space">
                  {delayRows.map((row) => {
                    const resource = compilation?.ir.resources.find(
                      (item) => item.id === row.activity.resource_id,
                    );
                    return (
                      <li
                        key={row.activity.id}
                        className={row.delay === null || row.delay > 0 ? "late" : ""}
                      >
                        <div className="delay-name">
                          <strong className="event-name-md">
                            {activityName(row.activity.id)}
                          </strong>
                          <small>
                            原訂 {clock(row.planned)} →{" "}
                            {row.started !== null ? `模擬 ${clock(row.started)}` : "模擬未開始"}
                            {" "}· 長度 {number(row.activity.duration_min)} 分鐘
                          </small>
                        </div>
                        <div
                          className="delay-bar"
                          title={row.delay === null ? "模擬未開始" : `${number(row.delay)} 分鐘`}
                        >
                          <i aria-hidden="true">
                            <span
                              style={{
                                width: `${row.delay === null ? 100 : maxDelay ? (row.delay / maxDelay) * 100 : 0}%`,
                              }}
                            />
                          </i>
                          <b>
                            {row.delay === null
                              ? "未開始"
                              : row.delay > 0
                                ? `${number(row.delay)} 分鐘`
                                : "準時"}
                          </b>
                        </div>
                        <p className="delay-cause">
                          {resource && `使用場地 ${resource.id}（同時可進行 ${resource.capacity} 項）`}
                          {resource && row.activity.depends_on.length ? "；" : ""}
                          {row.activity.depends_on.length
                            ? `需等「${row.activity.depends_on.map(activityName).join("」「")}」完成`
                            : ""}
                          {!resource && !row.activity.depends_on.length && "沒有共用場地或前置活動"}
                        </p>
                        {row.index !== undefined && (
                          <button
                            className="text-button"
                            onClick={() => openEvent(row.index!)}
                          >
                            事件詳情
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}
            {page === "event" && selectedEvent && (
              <>
                <button
                  className="back-button"
                  onClick={() => setPage(returnPage)}
                >
                  <span aria-hidden="true">←</span>
                  {returnPage === "risks"
                    ? "返回風險與應對"
                    : returnPage === "delays"
                      ? "返回延誤詳情"
                      : returnPage === "overview"
                        ? "返回活動總整理"
                        : "返回活動流程"}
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
                  {noAI && !insight ? (
                    <h4>事件資訊</h4>
                  ) : (
                    <>
                      <h4>這個事件要完成什麼？</h4>
                      <p className="event-description">
                        {insight?.description || "AI 尚未完成這一段的內容整理。"}
                      </p>
                    </>
                  )}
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
                <div className={noAI ? "section-space" : "two-column section-space"}>
                  {!noAI && (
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
                  )}
                  <section className="panel">
                    <h4>時程會受到什麼影響？</h4>
                    <p className="muted">
                      {noAI ? "依後端模擬計算。" : "AI 估算與模擬計算分別呈現。"}
                    </p>
                    <div className="timing-result">
                      <span>後端模擬的開始延誤</span>
                      <strong>
                        {eventResult && result
                          ? result.delays_min[eventResult.id] === undefined
                            ? "模擬結束前未開始"
                            : `${number(result.delays_min[eventResult.id])} 分鐘`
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
                {noAI ? (
                <section className="panel section-space">
                  <div className="section-heading">
                    <div>
                      <h4>模擬找出的延誤風險</h4>
                      <p className="muted">
                        後端把整天模擬多次（每次活動時長隨機變化）找出的延誤；頻率是模型條件下的結果，不是真實機率。
                      </p>
                    </div>
                    <span className="tag">模擬分析</span>
                  </div>
                  {simRisksFor(selected).length ? (
                    <div className="risk-list">
                      {simRisksFor(selected).map((risk, index) => (
                        <StudyRiskCard key={index} risk={risk} inEvent />
                      ))}
                    </div>
                  ) : (
                    <p className="muted">模擬中這個事件沒有明顯的延誤風險。</p>
                  )}
                </section>
                ) : (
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
                )}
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
                    {compilation && (
                      <button className="delay-link" onClick={showDelays}>
                        查看延誤詳情
                      </button>
                    )}
                  </div>
                </div>
              )}
              {compilation && (agentRun || agentError || phase === "agents") && (
                <div className="agent-panel">
                  <div className="agent-panel-head">
                    <h3>參加者行為模擬</h3>
                    <label>
                      參加者類型
                      <select
                        value={preset}
                        disabled={busy}
                        onChange={(event) =>
                          changePopulation(event.target.value as PopulationPreset)
                        }
                      >
                        {Object.entries(POPULATION_PRESETS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="agent-panel-note">
                    每位參加者與工作人員都依所選類型產生個人特徵（耐心、參與意願、步行速度、到場時間等）。
                    排隊與提早離開會影響上方的時程與延誤。參數未經實際資料校準，適合比較不同安排，不是精確預測。
                  </p>
                  {agentError && (
                    <p className="simulation-error" role="alert">
                      {agentError}（上方改顯示只依時程與場地計算的結果）
                    </p>
                  )}
                  {agentResult &&
                    (() => {
                      const summary = agentSummary(agentResult, compilation.ir);
                      return (
                        <>
                          <div className="simulation-stats">
                            <div>
                              <span>參加到最後</span>
                              <strong>
                                {summary.stayed} ／ {summary.participants} 人
                              </strong>
                            </div>
                            <div>
                              <span>提早離開</span>
                              <strong>{summary.early} 人</strong>
                            </div>
                            {summary.queue && summary.queue[1].max_queue > 0 && (
                              <div>
                                <span>服務台最長排隊：{summary.queue[0]}</span>
                                <strong>{summary.queue[1].max_queue} 人</strong>
                                {summary.queue[1].mean_service_wait_min !== null && (
                                  <small>
                                    平均等候{" "}
                                    {number(summary.queue[1].mean_service_wait_min)} 分鐘
                                  </small>
                                )}
                              </div>
                            )}
                            {summary.lowest && (
                              <div>
                                <span>出席最少：{summary.lowest[0]}</span>
                                <strong>{summary.lowest[1]} 人</strong>
                              </div>
                            )}
                          </div>
                          <ul className="agent-reasons">
                            {Object.entries(agentResult.leave_reasons)
                              .filter(([, count]) => count > 0)
                              .map(([reason, count]) => (
                                <li key={reason}>
                                  {leaveReasonLabels[reason] ?? reason}：{count} 人
                                </li>
                              ))}
                          </ul>
                          {agentResult.warnings.length > 0 && (
                            <ul className="agent-warnings">
                              {agentResult.warnings.map((warning) => (
                                <li key={warning}>{warning}</li>
                              ))}
                            </ul>
                          )}
                        </>
                      );
                    })()}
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
