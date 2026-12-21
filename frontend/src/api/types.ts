/**
 * Tipos del contrato de la API (docs/api.md).
 * Los nombres de campo coinciden exactamente con el backend FastAPI.
 */

export type UserRole = "admin" | "rrhh";

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  role: UserRole;
  name: string;
}

export interface MeResponse {
  id: number;
  email: string;
  name: string;
  role: UserRole;
}

export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
}

export interface UserResponse {
  id: number;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  created_at: string;
}

export interface UserCreateRequest {
  email: string;
  name: string;
  password: string;
  role: UserRole;
}

export interface UserPatchRequest {
  name?: string;
  role?: UserRole;
  active?: boolean;
  password?: string;
}

export interface CsvValidationError {
  row: number;
  column: string;
  message: string;
}

export interface DatasetUploadResponse {
  id: number;
  filename: string;
  rows: number;
  created_at: string;
  warnings: string[];
}

export interface DatasetSyncResponse {
  dataset_id: number;
  filename: string;
  total_rows: number;
  created: number;
  updated: number;
  unchanged_existing: number;
  warnings: string[];
}

export interface DatasetListItem {
  id: number;
  filename: string;
  rows: number;
  created_at: string;
  predicted?: boolean;
  at_risk_count?: number | null;
}

export interface PredictionResponse {
  dataset_id: number;
  employees: number;
  at_risk: number;
  model_version: string;
  threshold: number;
}

export type EmployeeRiskFilter = "alto" | "bajo";
export type EmployeeSortOption = "probability" | "-probability";
export type RiskTier = "bajo" | "medio" | "alto";
export type ConfidenceLevel = "alta" | "media" | "baja";

export interface EmployeeListItem {
  employee_id: number;
  job_role: string;
  department: string;
  probability: number | null;
  at_risk: boolean | null;
  risk_level?: RiskTier | null;
  confidence?: ConfidenceLevel | null;
}

export interface RiskFactor {
  factor: string;
  variable: string;
  valor: string | number | boolean | null;
  impacto: number;
  direccion: string;
  actionable: boolean;
}

export interface EmployeeRiskDetailResponse {
  employee_id: number;
  dataset_id: number;
  department?: string | null;
  job_role?: string | null;
  probability: number;
  threshold: number;
  high_risk_threshold?: number;
  at_risk: boolean;
  risk_level?: RiskTier;
  confidence?: ConfidenceLevel;
  model_version: string;
  factors: RiskFactor[];
}

export type RecommendationRiskLevel = "alto" | "medio";
export type RecommendationPriority = "alta" | "media" | "baja";
export type RecommendationTimeframe = "30 dias" | "60 dias" | "90 dias";
export type RecommendationStatus = "pendiente" | "aplicado" | "descartado";

export interface RecommendationAction {
  factor: string;
  accion: string;
  prioridad: RecommendationPriority;
  plazo: RecommendationTimeframe;
  justificacion: string;
}

export interface RecommendationResponse {
  id: number;
  employee_id: number;
  dataset_id: number;
  status: RecommendationStatus;
  comment: string | null;
  prompt_version: string;
  llm_model: string;
  created_at: string;
  resumen: string;
  nivel_riesgo: RecommendationRiskLevel;
  acciones: RecommendationAction[];
  advertencias: string[];
}

export interface RecommendationUpdateRequest {
  status: "aplicado" | "descartado";
  comment?: string | null;
}

export interface ModelInfoResponse {
  version: string;
  threshold: number;
  high_risk_threshold?: number;
  variant: string | null;
  trained_at: string | null;
}

export type AuditLogOutcome = "ok" | "denied" | "error";

export interface AuditLogItem {
  id: number;
  user_id: number | null;
  user_name: string | null;
  user_email: string | null;
  user_role: string | null;
  action: string;
  resource: string | null;
  outcome: AuditLogOutcome;
  detail: string | null;
  created_at: string;
}

export interface AuditLogListResponse {
  total: number;
  items: AuditLogItem[];
}

export interface AuditLogQueryParams {
  action?: string;
  outcome?: AuditLogOutcome;
  user_id?: number;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

export interface EmployeeEvaluationHistoryItem {
  prediction_id: number;
  dataset_id: number;
  dataset_filename: string;
  department: string;
  job_role: string;
  probability: number;
  threshold: number;
  at_risk: boolean;
  model_version: string;
  evaluated_at: string;
}

export interface EmployeePlanHistoryItem {
  id: number;
  dataset_id: number;
  dataset_filename: string;
  status: RecommendationStatus;
  comment: string | null;
  prompt_version: string;
  llm_model: string;
  created_at: string;
  resumen: string;
  nivel_riesgo: RecommendationRiskLevel;
  acciones: RecommendationAction[];
  advertencias: string[];
}

export interface EmployeeHistoryResponse {
  employee_id: number;
  latest_department: string | null;
  latest_job_role: string | null;
  evaluations: EmployeeEvaluationHistoryItem[];
  plans: EmployeePlanHistoryItem[];
}

export interface EmployeeHistoryQueryParams {
  date_from?: string;
  date_to?: string;
}

export interface SystemSettingsResponse {
  risk_threshold: number;
  risk_threshold_default: number;
  risk_threshold_is_custom: boolean;
  high_risk_threshold: number;
  high_risk_threshold_default: number;
  high_risk_threshold_is_custom: boolean;
  max_csv_rows: number;
  max_csv_rows_default: number;
  max_csv_rows_is_custom: boolean;
  updated_at: string | null;
  updated_by_name: string | null;
}

export interface SystemSettingsUpdateRequest {
  risk_threshold?: number | null;
  high_risk_threshold?: number | null;
  max_csv_rows?: number | null;
}
