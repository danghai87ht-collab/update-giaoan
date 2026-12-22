import {
  apiDownloadBlob,
  apiRequest,
  apiStreamRequest,
} from "./apiClient.ts";
import type {
  AnalysisSessionSnapshot,
  ComparisonItem,
  DecisionState,
  DocumentCategory,
} from "../types.ts";

export interface ProviderStatus {
  provider: "gemini" | "openai";
  label: string;
  configured: boolean;
  connected: boolean;
  status: "connected" | "waiting_config" | "error";
  model: string;
  secretNameHint: string;
  latencyMs?: number;
  httpStatus?: number;
  errorCode?: string;
  message: string;
  remediation?: string;
  checkedAt: string;
}

export interface HealthStatus {
  status: string;
  service?: string;
  timestamp: string;
  version?: string;
  environment?: string;
}

export interface DiagnosticServiceItem {
  id: "frontend" | "backend" | "gateway" | "postgres" | "storage" | "gemini" | "openai";
  name: string;
  status: "ok" | "waiting_config" | "error";
  checkedAt: string;
  latencyMs: number;
  errorCode?: string;
  httpStatus?: number;
  message: string;
  remediation?: string;
}

export interface DiagnosticsResponse {
  checkedAt: string;
  probeAi: boolean;
  services: DiagnosticServiceItem[];
}

export function checkServer() {
  return apiRequest<HealthStatus>("/system/health", { timeoutMs: 12000 });
}

export function getDiagnostics(probeAi = false) {
  return apiRequest<DiagnosticsResponse>(
    `/system/diagnostics?probeAi=${probeAi ? "true" : "false"}`,
    { timeoutMs: 45000 }
  );
}

export function getAIProviders() {
  return apiRequest<ProviderStatus[]>("/ai/providers");
}

export function testAIProvider(provider: "gemini" | "openai") {
  return apiRequest<ProviderStatus>("/ai/providers/test", {
    method: "POST",
    body: JSON.stringify({ provider }),
    timeoutMs: 35000,
  });
}

export async function uploadDocument(
  file: File,
  documentType: string
) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("documentType", documentType);
  return apiRequest("/documents/upload", {
    method: "POST",
    body: formData,
  });
}

export function startDocumentAnalysis(payload: {
  sessionId?: string;
  lessonPlanId: string;
  textbookIds: string[];
  provider: "gemini" | "openai" | "combined";
}) {
  return apiRequest("/analysis/start", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// Session & Lesson Plan operations (all routed through shared API_URL)
export function createOrGetSession(sessionId?: string) {
  return apiRequest<AnalysisSessionSnapshot>("/session", {
    method: "POST",
    body: JSON.stringify(sessionId ? { sessionId } : {}),
  });
}

export function deleteSession(sessionId: string) {
  return apiRequest<{ ok: boolean }>(`/session/${sessionId}`, {
    method: "DELETE",
  });
}

export function uploadSessionFiles(
  sessionId: string,
  category: DocumentCategory,
  files: File[]
) {
  const formData = new FormData();
  formData.append("category", category);
  files.forEach((f) => formData.append("files", f));
  return apiRequest<AnalysisSessionSnapshot & { uploadErrors?: string[] }>(
    `/session/${sessionId}/upload`,
    {
      method: "POST",
      body: formData,
      timeoutMs: 120000,
    }
  );
}

export function removeSessionDocument(sessionId: string, docId: string) {
  return apiRequest<AnalysisSessionSnapshot>(
    `/session/${sessionId}/documents/${docId}`,
    { method: "DELETE" }
  );
}

export function reorderSessionLessons(sessionId: string, orderIds: string[]) {
  return apiRequest<AnalysisSessionSnapshot>(
    `/session/${sessionId}/lessons/reorder`,
    {
      method: "POST",
      body: JSON.stringify({ orderIds }),
    }
  );
}

export function loadSampleSession(sessionId: string) {
  return apiRequest<AnalysisSessionSnapshot>(
    `/session/${sessionId}/load-sample`,
    { method: "POST" }
  );
}

export function startSessionAnalysisStream(sessionId: string) {
  return apiStreamRequest(`/session/${sessionId}/analyze`, { method: "POST" });
}

export function updateComparisonItem(
  sessionId: string,
  itemId: string,
  payload: { decision?: DecisionState; teacherEditedSnippet?: string }
) {
  return apiRequest<AnalysisSessionSnapshot>(
    `/session/${sessionId}/comparisons/${itemId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function bulkUpdateComparisons(
  sessionId: string,
  action: "accept_all_sourced" | "reject_all_pending" | "reset_pending"
) {
  return apiRequest<AnalysisSessionSnapshot>(
    `/session/${sessionId}/comparisons/bulk`,
    {
      method: "POST",
      body: JSON.stringify({ action }),
    }
  );
}

export function rewriteComparisonItem(
  sessionId: string,
  itemId: string,
  supplementaryNote?: string
) {
  return apiRequest<{
    snapshot: AnalysisSessionSnapshot;
    updatedItem: ComparisonItem;
  }>(`/session/${sessionId}/comparisons/${itemId}/rewrite`, {
    method: "POST",
    body: JSON.stringify({ supplementaryNote }),
  });
}

export function rewriteAllUnverifiedItems(sessionId: string) {
  return apiRequest<{
    snapshot: AnalysisSessionSnapshot;
    summary: {
      total: number;
      rewrittenVerified: number;
      rewrittenWithWarnings: number;
      stillInsufficient: number;
    };
  }>(`/session/${sessionId}/comparisons/rewrite-unverified`, {
    method: "POST",
    timeoutMs: 180000,
  });
}

export function reverifySession(sessionId: string) {
  return apiRequest<AnalysisSessionSnapshot>(`/session/${sessionId}/reverify`, {
    method: "POST",
  });
}

export function downloadExportPath(path: string) {
  return apiDownloadBlob(path);
}
