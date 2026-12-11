import { apiRequest } from "./client";
import type {
  DatasetListItem,
  DatasetUploadResponse,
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

  // Usuarios (solo admin)
  listUsers(): Promise<UserResponse[]> {
    return apiRequest<UserResponse[]>("/users");
  },

  createUser(payload: UserCreateRequest): Promise<UserResponse> {
    return apiRequest<UserResponse>("/users", {
      method: "POST",
      body: payload,
    });
  },

  updateUser(userId: number, payload: UserPatchRequest): Promise<UserResponse> {
    return apiRequest<UserResponse>(`/users/${userId}`, {
      method: "PATCH",
      body: payload,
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

  listDatasets(): Promise<DatasetListItem[]> {
    return apiRequest<DatasetListItem[]>("/datasets");
  },

  // Predicción y riesgo (HU13, HU15)
  predictDataset(datasetId: number): Promise<PredictionResponse> {
    return apiRequest<PredictionResponse>(`/datasets/${datasetId}/predict`, {
      method: "POST",
    });
  },

  listDatasetEmployees(
    datasetId: number,
    params?: { risk?: EmployeeRiskFilter; sort?: EmployeeSortOption },
  ): Promise<EmployeeListItem[]> {
    return apiRequest<EmployeeListItem[]>(`/datasets/${datasetId}/employees`, {
      query: {
        risk: params?.risk,
        sort: params?.sort,
      },
    });
  },

  getEmployeeRisk(
    employeeId: number,
    datasetId: number,
  ): Promise<EmployeeRiskDetailResponse> {
    return apiRequest<EmployeeRiskDetailResponse>(`/employees/${employeeId}/risk`, {
      query: { dataset_id: datasetId },
    });
  },

  // Recomendaciones LLM (HU16–HU18)
  createRecommendation(
    employeeId: number,
    datasetId: number,
  ): Promise<RecommendationResponse> {
    return apiRequest<RecommendationResponse>(
      `/employees/${employeeId}/recommendation`,
      {
        method: "POST",
        query: { dataset_id: datasetId },
      },
    );
  },

  listRecommendations(
    employeeId: number,
    datasetId: number,
  ): Promise<RecommendationResponse[]> {
    return apiRequest<RecommendationResponse[]>(
      `/employees/${employeeId}/recommendations`,
      {
        query: { dataset_id: datasetId },
      },
    );
  },

  updateRecommendation(
    recommendationId: number,
    payload: RecommendationUpdateRequest,
  ): Promise<RecommendationResponse> {
    return apiRequest<RecommendationResponse>(`/recommendations/${recommendationId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  // Utilidades
  getModelInfo(): Promise<ModelInfoResponse> {
    return apiRequest<ModelInfoResponse>("/model/info");
  },
};
