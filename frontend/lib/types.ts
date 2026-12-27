export type ThemeMode = 'dark' | 'light' | 'system';

export type NavRoute = '/' | '/research' | '/explore' | '/data-quality' | '/privacy';

export type LabOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';

export type ExploreTab = 'diagnosis' | 'lab' | 'drug';

export interface QuerySuccessResponse {
  query_type: 'research' | 'diagnosis' | 'lab' | 'drug';
  patient_count: number;
  suppressed: false;
  label: string;
  parameters: Record<string, string | number>;
  source: 'live_api' | 'reference_snapshot';
}

export interface QuerySuppressedResponse {
  suppressed: true;
  status: 403;
  detail: string;
  message: string;
  source: 'live_api' | 'reference_snapshot';
}

export interface QueryErrorResponse {
  suppressed: false;
  status: number;
  detail: string;
  message: string;
}

export interface NormalizationRuleItem {
  rule_id: string;
  table: string;
  rule_name: string;
  description: string;
  rows_affected: number;
  unit: 'rows';
}

export interface NormalizationReportResponse {
  source: 'live_api' | 'reference_snapshot';
  note: string;
  total_rows_affected: number;
  rules: NormalizationRuleItem[];
}

export interface RejectionItem {
  file: string;
  reason: string;
  rows_rejected: number;
}

export interface RejectionReportResponse {
  source: 'live_api' | 'reference_snapshot';
  note: string;
  total_rows_rejected: number;
  by_file: { file: string; rows_rejected: number }[];
  by_reason: RejectionItem[];
}

export interface CohortFunnelStep {
  id: string;
  order: number;
  title: string;
  description: string;
  patient_count: number | null;
  suppressed: boolean;
  suppression_reason?: string;
}

export interface ResearchReportResponse {
  source: 'live_api' | 'reference_snapshot';
  question: string;
  summary: string;
  threshold: number;
  final_count: number | null;
  final_suppressed: boolean;
  suppression_message?: string;
  steps: CohortFunnelStep[];
}

export interface SystemStatusResponse {
  status: 'ok' | 'degraded' | 'uninitialized' | 'snapshot' | 'offline';
  database_connected: boolean;
  clean_tables_ready: boolean;
  total_patients: number | null;
  min_count_threshold: number;
  source: 'live_api' | 'reference_snapshot';
}

export interface DashboardDistributionResponse {
  source: 'live_api' | 'reference_snapshot';
  threshold: number;
  diagnoses: Array<{ code: string; description: string; patient_count: number }>;
  drugs: Array<{ generic_name: string; patient_count: number }>;
  labs: Array<{ code: string; description: string; units: string; patient_count: number }>;
}

export interface ImportJobStatusResponse {
  job_id: string;
  status: 'queued' | 'ingesting' | 'normalizing' | 'deidentifying' | 'querying' | 'completed' | 'failed';
  progress: number;
  stage: string;
  files: string[];
  error?: string | null;
}

export interface ImportJobReportResponse {
  job_id: string;
  status: 'completed';
  privacy_audit_status: 'PASS' | 'FAIL';
  loaded_per_table: Record<string, number>;
  rejected_at_ingestion: Record<string, number>;
  normalization: NormalizationReportResponse;
  rejections: RejectionReportResponse;
  research: ResearchReportResponse;
  research_count: number | null;
}

export interface NavigationItem {
  href: NavRoute;
  label: string;
  shortLabel: string;
  description: string;
  iconKey: 'overview' | 'research' | 'explore' | 'quality' | 'privacy';
}
