export type SourceStatus = "confirmed" | "inferred" | "missing" | "unverified";
export interface Sourced {
  status: SourceStatus;
  pages: number[];
  quote?: string | null;
  note?: string | null;
}
export interface Item extends Sourced {
  label: string;
  value: string | null;
}
export interface TimelineEvent extends Sourced {
  start: string | null;
  end: string | null;
  activity: string;
  venue: string | null;
  location_detail?: string | null;
  responsible: string | null;
}
export type AgentKind =
  "participant" | "staff" | "speaker" | "security" | "volunteer";
/** 文件中的一個角色與人數（後端 RoleCount），編譯時會成為 EventSimIR.agents。 */
export interface RoleCount extends Sourced {
  role: string;
  kind: AgentKind;
  count: number;
}
export interface KnowledgeBase {
  title: string;
  overview: Item[];
  timeline: TimelineEvent[];
  timeline_notes: Item[];
  human_resources: Item[];
  venues: (Sourced & {
    name: string;
    usage: string | null;
    capacity: number | null;
  })[];
  equipment: Item[];
  budget: Item[];
  constraints: Item[];
  participant_profiles: Item[];
  scenarios: { title: string; fields: Item[] }[];
  dependencies: (Sourced & {
    source_event: string;
    triggered_event: string | null;
    subsequent_impact: string | null;
    final_impact: string | null;
  })[];
  risks: (Sourced & {
    risk: string;
    probability: string | null;
    impact: string | null;
    mitigation: string | null;
  })[];
  contingency: Item[];
  data_issues: { description: string; pages: number[] }[];
  required_data: { item: string; purpose: string | null; priority: string }[];
  /** 舊版後端沒有這個欄位。 */
  roles?: RoleCount[];
}
export interface KnowledgeResponse {
  schema_version: string;
  generated_at: string;
  source: { file_name: string; document_id: string };
  markdown: string;
  knowledge_base: KnowledgeBase;
  /** 被核對降級為「待查證」的項目（舊版後端沒有）。 */
  verification?: { downgraded_to_unverified: string[] };
  llm?: {
    model: string | null;
    prompt_version: string;
    calls: Record<string, unknown>[];
  };
  /** 示範模式（PLAN2SIM_FIXTURE）才有：不論上傳什麼檔案，都使用預先產生的結果。 */
  fixture?: PlanFixture;
}
export interface AIRisk {
  title: string;
  trigger: string;
  impact: string;
  mitigation: string;
  responsible: string | null;
  delay_min: number | null;
  delay_max: number | null;
  basis: string;
}
export interface EventInsight {
  timeline_index: number;
  description: string;
  resources: {
    name: string;
    quantity: string | null;
    source: "document" | "suggested";
  }[];
  risks: AIRisk[];
}
export interface Analysis {
  category: string;
  category_reason: string;
  summary: string;
  organizer: string | null;
  coordinator: string | null;
  events: EventInsight[];
  model: string;
}
export interface EventModel {
  name: string;
  resources: { id: string; capacity: number }[];
  activities: {
    id: string;
    planned_start_min: number;
    duration_min: number;
    resource_id?: string | null;
    depends_on: string[];
    /** 可壓縮活動（例如休息）最短可縮到幾分鐘；null 代表不可壓縮（ADR-009）。 */
    min_duration_min?: number | null;
  }[];
  agents: { role: string; count: number; behavior_modules: string[] }[];
}
export interface SimulationResult {
  model_name: string;
  seed: number;
  completed_activities: number;
  total_activities: number;
  makespan_min: number;
  events: {
    sequence: number;
    sim_time_min: number;
    event_type: string;
    activity_id: string;
    resource_id: string | null;
  }[];
  delays_min: Record<string, number>;
  note: string;
}
export interface Experiment {
  id: string;
  status: "PENDING" | "RUNNING" | "DONE" | "FAILED";
  seed: number;
  result: SimulationResult | null;
  error: string | null;
}
// Agent world (POST /api/v1/agent-runs): every participant and staff member is
// an agent generated from a population preset, so their traits change the result.
export const POPULATION_PRESETS = {
  camp: "營隊（學員幾乎全程參加）",
  conference: "研討會／講座（以一般成年人為主）",
  campus_open_day: "校園開放日（學生、親子、行動不便者混合）",
  accompanying_children: "帶小孩同行（步行較慢、3～4 人一起）",
  mobility_assistance: "需要行動協助（步行較慢、有人陪同）",
} as const;
export type PopulationPreset = keyof typeof POPULATION_PRESETS;
/** 舊名稱（PR #3），與下方 Agent 世界型別相同。 */
export type AgentActivityStats = ActivityStats;
export type AgentRunResult = AgentWorldSummary;
export interface CompilationIssue {
  field_path: string;
  code: string;
  message: string;
}
export interface Assumption {
  field_path: string;
  value: unknown;
  rationale: string;
}
export interface Compilation {
  ir: EventModel;
  model_hash: string;
  needs_review: {
    field_path: string;
    value: unknown;
    status: string;
    rationale: string | null;
  }[];
  warnings: CompilationIssue[];
  /** 編譯報告：來源對照、事實、假設與問題（結構由後端 build_report 決定）。 */
  report?: Record<string, unknown>;
}

/** 三種背景工作（Experiment、Agent 世界、情境研究）共用的狀態。 */
export type JobStatus = "PENDING" | "RUNNING" | "DONE" | "FAILED";
export interface SimulationRun<Result> {
  id: string;
  kind: "agent_world" | "study";
  status: JobStatus;
  seed: number;
  params: Record<string, unknown>;
  created_at: string;
  finished_at: string | null;
  error: string | null;
  result: Result | null;
}
export interface Page<T> {
  total: number;
  offset: number;
  limit: number;
  items: T[];
}

// ---------------------------------------------------------------- Agent 世界
export interface Archetype {
  label: string;
  goals: string[];
  interests: string[];
}
export interface ArchetypeSet {
  version: string;
  event: string;
  choices: string[];
  model: string | null;
  archetypes: Record<string, Archetype[]>;
}
export interface AgentRunParams {
  population?: PopulationPreset;
  population_overrides?: Record<string, unknown> | null;
  schedule?: "engine" | "agents";
  seats?: Record<string, number>;
  service_activities?: string[] | null;
  grant_late_required?: boolean;
  generate_archetypes?: {
    event?: string | null;
    counts?: Record<string, number> | null;
    choices?: string[] | null;
  } | null;
  archetypes?: ArchetypeSet | null;
}
export interface ActivityStats {
  kind: "service" | "session" | string;
  attendance: number;
  max_queue: number;
  max_overflow: number;
  mean_service_wait_min: number | null;
  speaker_overrun_min: number | null;
}
export interface AgentWorldSummary {
  schema_version: string;
  agent_count: number;
  event_count: number;
  activities: SimulationResult;
  joined: Record<string, number>;
  completed: Record<string, number>;
  leave_reasons: Record<string, number>;
  rejected: Record<string, number>;
  activity_stats: Record<string, ActivityStats>;
  late_granted: Record<string, number>;
  dispatches: number;
  lead_in_min: number;
  warnings: string[];
  note: string;
  /** 有用人物原型時才有。 */
  archetypes?: {
    generated: boolean;
    sha256: string;
    set: ArchetypeSet;
    llm: { model: string | null; calls: unknown[] } | null;
  };
}
export interface AgentEvent {
  sequence: number;
  /** 原本議程的時間；提早到的人可能是負數。 */
  sim_time_min: number;
  agent_id: string;
  action: string;
  target: string | null;
  reason: string | null;
  accepted: boolean;
}
export interface AgentFinalState {
  agent_id: string;
  location: string | null;
  active_goal: string | null;
  status: string;
  beliefs: Record<string, unknown>;
  role: string;
  behavior: string;
  group_id: string | null;
  profile?: { role: string; goals: string[]; archetype: string | null };
}
export type AgentRun = SimulationRun<AgentWorldSummary>;

// ---------------------------------------------------------------- 情境研究
export interface StudyParams {
  replications?: number;
  sigma?: number;
  low?: number;
  high?: number;
  constraints?: Record<string, unknown> | null;
  goals?: Record<string, unknown> | null;
}
export interface KpiStats {
  mean: number;
  ci_low: number;
  ci_high: number;
  sd: number;
  p50: number;
  p95: number;
}
export interface KpiDiff {
  mean_diff: number;
  ci_low: number;
  ci_high: number;
  share_lower: number;
}
export type KpiName =
  "makespan_min" | "total_delay_min" | "max_delay_min" | "delayed_activities";
export interface StudyScenario {
  name: string;
  seed: number;
  overrides: Record<string, unknown>;
  injected_events: Record<string, unknown>[];
  kpi: Record<KpiName, KpiStats>;
  mean_utilization: Record<string, number>;
  vs_baseline: Record<KpiName, KpiDiff> | null;
}
export interface StudyRisk {
  risk_type: "SCHEDULE_DELAY" | "DEPENDENCY_PROPAGATION" | string;
  activity_id: string;
  cause_id: string | null;
  frequency: number;
  mean_delay_min: number;
  candidate_chain: string[];
  counterfactual_reduction_min: number | null;
  counterfactual_supported: boolean | null;
  run_index: number;
  supporting_event_ids: number[];
  assumption_notes: string[];
}
export interface ImprovementProposal {
  changes: { resource_capacity_deltas?: Record<string, number> };
  estimated_cost: number | null;
  validation: Record<KpiName, KpiDiff>;
  assumption_notes: string[];
}
export interface StudyReport {
  schema_version: string;
  seed: number;
  replications: number;
  duration_noise: Record<string, unknown>;
  scenarios: StudyScenario[];
  risks: StudyRisk[];
  optimization: {
    constraints: Record<string, unknown>;
    goals: Record<string, unknown>;
    proposals: ImprovementProposal[];
  };
  limitations: string[];
}
export type Study = SimulationRun<StudyReport>;

// ---------------------------------------------------------------- 示範模式
/** 屬性的抽樣方式（後端 population 的 provenance）。 */
export interface AttributeProvenance {
  distribution: string;
  params?: Record<string, unknown>;
  calibrated?: boolean;
  clip?: number[];
  note?: string;
  depends_on?: string[];
  group_member_corr?: number;
}
export interface AgentProfile {
  agent_id: string;
  role: string;
  goals: string[];
  attributes: Record<string, unknown> & {
    archetype?: { label: string; model?: string | null };
    provenance?: Record<string, AttributeProvenance>;
  };
}
export interface PlanFixture {
  /** fixtures/ 底下的資料夾名稱。 */
  name: string;
  /** 補值用的假設（含依據），編譯時一起送出。 */
  assumptions: Assumption[];
  /** Agent 模擬的參數（人口、座位、小隊指派、人物原型）。 */
  agent_params: AgentRunParams;
  /** 用同一組參數與 seed 產生的每位 Agent 設定檔。 */
  profiles: {
    note: string;
    seed: number;
    archetypes_model: string | null;
    profiles: AgentProfile[];
  };
  /** Gemini 那次跑好的結果（只有摘要，沒有逐位 Agent 的明細）。 */
  results: {
    note: string;
    agent_run: AgentRun;
    study: Study;
  };
}
