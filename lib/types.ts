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
export interface AgentActivityStats {
  kind: string;
  attendance: number;
  max_queue: number;
  max_overflow: number;
  speaker_overrun_min: number;
  mean_service_wait_min: number | null;
}
export interface AgentRunResult {
  activities: SimulationResult;
  agent_count: number;
  joined: Record<string, number>;
  completed: Record<string, number>;
  leave_reasons: Record<string, number>;
  activity_stats: Record<string, AgentActivityStats>;
  warnings: string[];
  note: string;
}
export interface AgentRun {
  id: string;
  status: "PENDING" | "RUNNING" | "DONE" | "FAILED";
  seed: number;
  error: string | null;
  result: AgentRunResult | null;
}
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
}
