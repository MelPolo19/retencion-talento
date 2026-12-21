import { apiDownloadBlob, apiRequest, type BlobDownloadResult } from "./client";
import type {
  AuditLogListResponse,
  AuditLogQueryParams,
  ChangePasswordRequest,
  DatasetListItem,
  DatasetSyncResponse,
  DatasetUploadResponse,
  EmployeeHistoryQueryParams,
  EmployeeHistoryResponse,
  EmployeeListItem,
  EmployeeRiskDetailResponse,
  EmployeeRiskFilter,
  EmployeeSortOption,
  LoginRequest,
  LoginResponse,
  MeResponse,
  ModelInfoResponse,
  PredictionResponse,
  RecommendationResponse,
  RecommendationUpdateRequest,
  SystemSettingsResponse,
  SystemSettingsUpdateRequest,
  UserCreateRequest,
  UserPatchRequest,
  UserResponse,
} from "./types";

export const api = {
  // Autenticación
  login(payload: LoginRequest): Promise<LoginResponse> {
    return apiRequest<LoginResponse>("/auth/login", {
      method: "POST",
      body: payload,
      skipAuth: true,
    });
  },

  me(): Promise<MeResponse> {
    return apiRequest<MeResponse>("/auth/me");
  },

  changePassword(
    payload: ChangePasswordRequest,
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    return apiRequest<void>("/auth/me/password", {
      method: "PATCH",
      body: payload,
      signal: options?.signal,
    });
  },

  // Usuarios (solo admin)
  listUsers(options?: { signal?: AbortSignal }): Promise<UserResponse[]> {
    return apiRequest<UserResponse[]>("/users", {
      signal: options?.signal,
    });
  },

  createUser(
    payload: UserCreateRequest,
    options?: { signal?: AbortSignal },
  ): Promise<UserResponse> {
    return apiRequest<UserResponse>("/users", {
      method: "POST",
      body: payload,
      signal: options?.signal,
    });
  },

  updateUser(
    userId: number,
    payload: UserPatchRequest,
    options?: { signal?: AbortSignal },
  ): Promise<UserResponse> {
    return apiRequest<UserResponse>(`/users/${userId}`, {
      method: "PATCH",
      body: payload,
      signal: options?.signal,
    });
  },

  // Datasets (HU06–HU07)
  uploadDataset(file: File): Promise<DatasetUploadResponse> {
    const formData = new FormData();
    formData.append("file", file);
    return apiRequest<DatasetUploadResponse>("/datasets", {
      method: "POST",
      body: formData,
    });
  },

  syncDataset(datasetId: number, file: File): Promise<DatasetSyncResponse> {
    const formData = new FormData();
    formData.append("file", file);
    return apiRequest<DatasetSyncResponse>(`/datasets/${datasetId}/sync`, {
      method: "POST",
      body: formData,
    });
  },

  listDatasets(options?: { signal?: AbortSignal }): Promise<DatasetListItem[]> {
    return apiRequest<DatasetListItem[]>("/datasets", {
      signal: options?.signal,
    });
  },

  deleteDataset(
    datasetId: number,
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    return apiRequest<void>(`/datasets/${datasetId}`, {
      method: "DELETE",
      signal: options?.signal,
    });
  },

  // Predicción y riesgo (HU13, HU15)
  predictDataset(
    datasetId: number,
    options?: { signal?: AbortSignal },
  ): Promise<PredictionResponse> {
    return apiRequest<PredictionResponse>(`/datasets/${datasetId}/predict`, {
      method: "POST",
      signal: options?.signal,
    });
  },

  listDatasetEmployees(
    datasetId: number,
    params?: { risk?: EmployeeRiskFilter; sort?: EmployeeSortOption },
    options?: { signal?: AbortSignal },
  ): Promise<EmployeeListItem[]> {
    return apiRequest<EmployeeListItem[]>(`/datasets/${datasetId}/employees`, {
      query: {
        risk: params?.risk,
        sort: params?.sort,
      },
      signal: options?.signal,
    });
  },

  getEmployeeRisk(
    employeeId: number,
    datasetId: number,
    options?: { signal?: AbortSignal },
  ): Promise<EmployeeRiskDetailResponse> {
    return apiRequest<EmployeeRiskDetailResponse>(`/employees/${employeeId}/risk`, {
      query: { dataset_id: datasetId },
      signal: options?.signal,
    });
  },

  // Recomendaciones LLM (HU16–HU18)
  createRecommendation(
    employeeId: number,
    datasetId: number,
    options?: { signal?: AbortSignal },
  ): Promise<RecommendationResponse> {
    return apiRequest<RecommendationResponse>(
      `/employees/${employeeId}/recommendation`,
      {
        method: "POST",
        query: { dataset_id: datasetId },
        signal: options?.signal,
      },
    );
  },

  listRecommendations(
    employeeId: number,
    datasetId: number,
    options?: { signal?: AbortSignal },
  ): Promise<RecommendationResponse[]> {
    return apiRequest<RecommendationResponse[]>(
      `/employees/${employeeId}/recommendations`,
      {
        query: { dataset_id: datasetId },
        signal: options?.signal,
      },
    );
  },

  updateRecommendation(
    recommendationId: number,
    payload: RecommendationUpdateRequest,
    options?: { signal?: AbortSignal },
  ): Promise<RecommendationResponse> {
    return apiRequest<RecommendationResponse>(`/recommendations/${recommendationId}`, {
      method: "PATCH",
      body: payload,
      signal: options?.signal,
    });
  },

  deleteRecommendation(
    recommendationId: number,
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    return apiRequest<void>(`/recommendations/${recommendationId}`, {
      method: "DELETE",
      signal: options?.signal,
    });
  },

  // Historial consolidado por empleado (HU23)
  getEmployeeHistory(
    employeeId: number,
    params?: EmployeeHistoryQueryParams,
    options?: { signal?: AbortSignal },
  ): Promise<EmployeeHistoryResponse> {
    return apiRequest<EmployeeHistoryResponse>(`/employees/${employeeId}/history`, {
      query: {
        date_from: params?.date_from,
        date_to: params?.date_to,
      },
      signal: options?.signal,
    });
  },

  // Exportaciones CSV (HU24–HU25)
  exportRiskCsv(
    datasetId: number,
    options?: {
      signal?: AbortSignal;
      risk?: EmployeeRiskFilter;
      dept?: string;
      q?: string;
    },
  ): Promise<BlobDownloadResult> {
    return apiDownloadBlob(`/datasets/${datasetId}/export/risk.csv`, {
      query: {
        risk: options?.risk,
        dept: options?.dept,
        q: options?.q,
      },
      signal: options?.signal,
    });
  },

  exportPlansCsv(
    datasetId: number,
    options?: { signal?: AbortSignal },
  ): Promise<BlobDownloadResult> {
    return apiDownloadBlob(`/datasets/${datasetId}/export/plans.csv`, {
      signal: options?.signal,
    });
  },

  // Auditoría y trazabilidad (HU27, solo admin)
  listAuditLogs(
    params?: AuditLogQueryParams,
    options?: { signal?: AbortSignal },
  ): Promise<AuditLogListResponse> {
    return apiRequest<AuditLogListResponse>("/audit-logs", {
      query: {
        action: params?.action,
        outcome: params?.outcome,
        user_id: params?.user_id,
        date_from: params?.date_from,
        date_to: params?.date_to,
        limit: params?.limit,
        offset: params?.offset,
      },
      signal: options?.signal,
    });
  },

  // Parámetros generales (HU26)
  getSettings(options?: { signal?: AbortSignal }): Promise<SystemSettingsResponse> {
    return apiRequest<SystemSettingsResponse>("/settings", {
      signal: options?.signal,
    });
  },

  updateSettings(
    payload: SystemSettingsUpdateRequest,
    options?: { signal?: AbortSignal },
  ): Promise<SystemSettingsResponse> {
    return apiRequest<SystemSettingsResponse>("/settings", {
      method: "PATCH",
      body: payload,
      signal: options?.signal,
    });
  },

  resetSettings(options?: { signal?: AbortSignal }): Promise<SystemSettingsResponse> {
    return apiRequest<SystemSettingsResponse>("/settings/reset", {
      method: "POST",
      signal: options?.signal,
    });
  },

  // Utilidades
  getModelInfo(options?: { signal?: AbortSignal }): Promise<ModelInfoResponse> {
    return apiRequest<ModelInfoResponse>("/model/info", {
      signal: options?.signal,
    });
  },
};
