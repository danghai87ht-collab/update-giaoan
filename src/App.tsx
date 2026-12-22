/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, SearchCheck } from "lucide-react";
import type {
  AnalysisProgressEvent,
  AnalysisSessionSnapshot,
  DecisionState,
  DocumentCategory,
} from "./types.ts";
import { OverviewSection } from "./components/OverviewSection.tsx";
import { UploadWorkspace } from "./components/UploadWorkspace.tsx";
import { ComparisonWorkspace } from "./components/ComparisonWorkspace.tsx";
import { VerificationExportView } from "./components/VerificationExportView.tsx";

type ActiveTab = "overview" | "upload" | "compare" | "export";

interface GeminiConfigStatus {
  configured: boolean;
  envVarName: "GEMINI_API_KEY" | "GOOGLE_API_KEY";
  model: string;
  runtime: "vercel" | "node";
  isPlaceholder: boolean;
  message: string;
}

const EMPTY_SESSION: AnalysisSessionSnapshot = {
  sessionId: "",
  lessons: [],
  references: [],
  extractedFacts: [],
  comparisons: [],
  verification: null,
  warnings: [],
  completedAt: null,
};

function normalizeSession(raw: unknown): AnalysisSessionSnapshot {
  if (!raw || typeof raw !== "object") {
    throw new Error("Dữ liệu phiên từ máy chủ không hợp lệ.");
  }
  const obj = raw as Partial<AnalysisSessionSnapshot>;
  if (typeof obj.sessionId !== "string" || !obj.sessionId) {
    throw new Error("Phản hồi phiên làm việc thiếu sessionId.");
  }
  return {
    sessionId: obj.sessionId,
    lessons: Array.isArray(obj.lessons) ? obj.lessons : [],
    references: Array.isArray(obj.references) ? obj.references : [],
    extractedFacts: Array.isArray(obj.extractedFacts) ? obj.extractedFacts : [],
    comparisons: Array.isArray(obj.comparisons) ? obj.comparisons : [],
    verification: obj.verification ?? null,
    warnings: Array.isArray(obj.warnings) ? obj.warnings : [],
    completedAt: typeof obj.completedAt === "string" ? obj.completedAt : null,
  };
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const contentType = res.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  if (!res.ok) {
    if (isJson) {
      const body = (await res.json()) as { error?: string; message?: string };
      throw new Error(body.error || body.message || `Lỗi máy chủ (${res.status}).`);
    }
    throw new Error(`Yêu cầu thất bại (${res.status}).`);
  }
  if (!isJson) {
    throw new Error("Máy chủ trả về dữ liệu không đúng định dạng JSON.");
  }
  return (await res.json()) as T;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [session, setSession] = useState<AnalysisSessionSnapshot>(EMPTY_SESSION);
  const [bootError, setBootError] = useState<string | null>(null);
  const [configStatus, setConfigStatus] = useState<GeminiConfigStatus | null>(null);
  const [isCheckingConfig, setIsCheckingConfig] = useState(false);
  const [isUploading, setIsUploading] = useState<DocumentCategory | null>(null);
  const [uploadNotice, setUploadNotice] = useState<{
    type: "error" | "info";
    text: string;
  } | null>(null);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgressEvent | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isReverifying, setIsReverifying] = useState(false);

  const checkConfigStatus = useCallback(async () => {
    setIsCheckingConfig(true);
    try {
      const status = await fetchJson<GeminiConfigStatus>("/api/config/status");
      setConfigStatus(status);
    } catch {
      // Keep silent if status check fails transiently; bootError handles server reachability
    } finally {
      setIsCheckingConfig(false);
    }
  }, []);

  const ensureSession = useCallback(async (): Promise<string> => {
    if (session.sessionId) return session.sessionId;
    const raw = await fetchJson<unknown>("/api/session", { method: "POST" });
    const data = normalizeSession(raw);
    setSession(data);
    return data.sessionId;
  }, [session.sessionId]);

  useEffect(() => {
    let active = true;
    fetchJson<unknown>("/api/session", { method: "POST" })
      .then((raw) => normalizeSession(raw))
      .then((data) => {
        if (active) {
          setBootError(null);
          setSession(data);
        }
      })
      .catch((err) => {
        if (!active) return;
        setBootError(
          err instanceof Error ? err.message : "Không thể khởi tạo phiên làm việc."
        );
      });

    fetchJson<GeminiConfigStatus>("/api/config/status")
      .then((status) => {
        if (active) setConfigStatus(status);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  const handleUploadFiles = async (category: DocumentCategory, files: File[]) => {
    setUploadNotice(null);
    setIsUploading(category);
    try {
      const sid = await ensureSession();
      const formData = new FormData();
      formData.append("category", category);
      for (const file of files) {
        formData.append("files", file);
      }
      const data = await fetchJson<AnalysisSessionSnapshot & { uploadErrors?: string[] }>(
        `/api/session/${sid}/upload`,
        {
          method: "POST",
          body: formData,
        }
      );
      setSession(normalizeSession(data));
      if (Array.isArray(data.uploadErrors) && data.uploadErrors.length > 0) {
        setUploadNotice({
          type: "error",
          text: data.uploadErrors.join(" · "),
        });
      }
    } catch (err) {
      setUploadNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Lỗi khi tải tệp lên.",
      });
    } finally {
      setIsUploading(null);
    }
  };

  const handleRemoveDoc = async (docId: string) => {
    if (!session.sessionId) return;
    try {
      const raw = await fetchJson<unknown>(
        `/api/session/${session.sessionId}/documents/${docId}`,
        { method: "DELETE" }
      );
      setSession(normalizeSession(raw));
    } catch (err) {
      setUploadNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Không thể xóa tài liệu.",
      });
    }
  };

  const handleReorderLessons = async (orderIds: string[]) => {
    if (!session.sessionId) return;
    try {
      const raw = await fetchJson<unknown>(
        `/api/session/${session.sessionId}/lessons/reorder`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderIds }),
        }
      );
      setSession(normalizeSession(raw));
    } catch (err) {
      setUploadNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Không thể sắp xếp lại giáo án.",
      });
    }
  };

  const handleLoadSample = async () => {
    setIsLoadingSample(true);
    setUploadNotice(null);
    setAnalysisError(null);
    setProgress(null);
    try {
      const sid = await ensureSession();
      const raw = await fetchJson<unknown>(`/api/session/${sid}/load-sample`, {
        method: "POST",
      });
      setSession(normalizeSession(raw));
      setUploadNotice({
        type: "info",
        text: "Đã nạp bộ tệp DOCX mẫu (Giáo án Địa lí 12 + Tài liệu cập nhật đối chiếu). Nhấn “NGHIÊN CỨU VÀ ĐỐI CHIẾU TÀI LIỆU” để chạy phân tích bằng Gemini.",
      });
      setActiveTab("upload");
    } catch (err) {
      setUploadNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Lỗi nạp bộ tệp mẫu.",
      });
    } finally {
      setIsLoadingSample(false);
    }
  };

  const handleClearSession = async () => {
    if (session.sessionId) {
      await fetch(`/api/session/${session.sessionId}`, { method: "DELETE" }).catch(
        () => undefined
      );
    }
    try {
      const raw = await fetchJson<unknown>("/api/session", { method: "POST" });
      setSession(normalizeSession(raw));
    } catch {
      setSession(EMPTY_SESSION);
    }
    setProgress(null);
    setAnalysisError(null);
    setUploadNotice({
      type: "info",
      text: "Đã xóa toàn bộ tài liệu trong bộ nhớ phiên làm việc.",
    });
  };

  const handleStartAnalyze = async () => {
    if (session.lessons.length === 0 || session.references.length === 0) {
      setActiveTab("upload");
      setUploadNotice({
        type: "info",
        text: "Vui lòng tải lên ít nhất 1 giáo án cũ và 1 sách giáo khoa mới hoặc tài liệu địa giới.",
      });
      return;
    }

    setActiveTab("upload");
    setIsAnalyzing(true);
    setAnalysisError(null);
    setProgress({
      type: "progress",
      step: 1,
      totalSteps: 6,
      stageLabel: "Bước 1/6 · Khởi tạo đọc tài liệu",
      detail: "Đang gửi yêu cầu phân tích tới máy chủ...",
      percent: 5,
    });

    try {
      const sid = await ensureSession();
      const res = await fetch(`/api/session/${sid}/analyze`, {
        method: "POST",
      });
      if (!res.ok) {
        let msg = `Không thể bắt đầu phân tích (${res.status}).`;
        try {
          const body = (await res.json()) as { error?: string; code?: string };
          if (body.error) msg = body.error;
          if (body.code === "GEMINI_API_KEY_MISSING") {
            void checkConfigStatus();
          }
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      if (!res.body) {
        throw new Error("Máy chủ không trả về luồng dữ liệu phân tích.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const processChunk = (chunk: string) => {
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (!line) return;
        let evt: AnalysisProgressEvent;
        try {
          evt = JSON.parse(line.slice(6)) as AnalysisProgressEvent;
        } catch {
          return;
        }
        setProgress(evt);
        if (evt.type === "complete" && evt.payload) {
          setSession(normalizeSession(evt.payload));
          setTimeout(() => setActiveTab("compare"), 450);
        } else if (evt.type === "error") {
          setAnalysisError(evt.error || evt.detail);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const chunk of events) {
          processChunk(chunk);
        }
      }
      if (buffer.trim()) {
        processChunk(buffer);
      }
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi phân tích tài liệu."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleUpdateItem = async (
    itemId: string,
    payload: { decision?: DecisionState; teacherEditedSnippet?: string }
  ) => {
    if (!session.sessionId) return;
    const raw = await fetchJson<unknown>(
      `/api/session/${session.sessionId}/comparisons/${itemId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    setSession(normalizeSession(raw));
  };

  const handleBulkAction = async (
    action: "accept_all_sourced" | "reject_all_pending" | "reset_pending"
  ) => {
    if (!session.sessionId) return;
    const raw = await fetchJson<unknown>(
      `/api/session/${session.sessionId}/comparisons/bulk`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      }
    );
    setSession(normalizeSession(raw));
  };

  const handleRewriteItem = async (
    itemId: string,
    supplementaryNote?: string
  ): Promise<{
    ok: boolean;
    outcome?: string;
    message?: string;
    error?: string;
  }> => {
    if (!session.sessionId) return { ok: false, error: "Phiên chưa sẵn sàng." };
    try {
      const data = await fetchJson<{
        updatedItem?: { rewriteAudit?: { outcome?: string } };
        snapshot?: unknown;
      }>(`/api/session/${session.sessionId}/comparisons/${itemId}/rewrite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplementaryNote }),
      });
      if (data.snapshot) setSession(normalizeSession(data.snapshot));
      const outcome = data.updatedItem?.rewriteAudit?.outcome;
      const msg =
        outcome === "rewritten_verified"
          ? "Đã viết lại theo SGK, xác minh trích dẫn khớp và không sót dữ liệu cũ."
          : outcome === "rewritten_with_warnings"
            ? "Đã viết lại theo SGK nhưng có lưu ý cần giáo viên rà soát lại."
            : "Đã rà soát sâu tài liệu SGK nhưng vẫn chưa đủ căn cứ — giữ nguyên nội dung cũ.";
      return { ok: true, outcome, message: msg };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Không thể viết lại mục chưa đủ căn cứ.",
      };
    }
  };

  const handleRewriteAllUnverified = async (): Promise<{
    ok: boolean;
    message?: string;
    error?: string;
  }> => {
    if (!session.sessionId) return { ok: false, error: "Phiên chưa sẵn sàng." };
    try {
      const data = await fetchJson<{
        summary: {
          total: number;
          rewrittenVerified: number;
          rewrittenWithWarnings: number;
          stillInsufficient: number;
        };
        snapshot?: unknown;
      }>(`/api/session/${session.sessionId}/comparisons/rewrite-unverified`, {
        method: "POST",
      });
      if (data.snapshot) setSession(normalizeSession(data.snapshot));
      const s = data.summary;
      return {
        ok: true,
        message: `Đã xử lý ${s.total} mục chưa đủ căn cứ: ${s.rewrittenVerified} đạt kiểm định SGK · ${s.rewrittenWithWarnings} cần lưu ý kiểm tra · ${s.stillInsufficient} vẫn thiếu căn cứ.`,
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Không thể chạy viết lại hàng loạt.",
      };
    }
  };

  const handleReverify = async () => {
    if (!session.sessionId) return;
    setIsReverifying(true);
    setBootError(null);
    try {
      const raw = await fetchJson<unknown>(
        `/api/session/${session.sessionId}/reverify`,
        { method: "POST" }
      );
      setSession(normalizeSession(raw));
    } catch (err) {
      setBootError(
        err instanceof Error ? err.message : "Không thể chạy lại kiểm tra 3 lượt."
      );
    } finally {
      setIsReverifying(false);
    }
  };

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: "overview", label: "Tổng quan" },
    { id: "upload", label: "Tải tài liệu" },
    { id: "compare", label: "Đối chiếu" },
    { id: "export", label: "Kiểm tra & Xuất" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A]">
      {/* Strict 3-zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 md:gap-8">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className="text-base font-bold tracking-tight text-[#0F4C5C] whitespace-nowrap shrink-0 cursor-pointer"
          >
            GIÁO ÁN UPDATE AI
          </button>

          <nav
            aria-label="Điều hướng chính"
            className="hidden md:flex items-center gap-6 lg:gap-8 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    active
                      ? "border-[#0F4C5C] text-slate-900 font-semibold"
                      : "border-transparent text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleStartAnalyze}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {isAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <SearchCheck className="w-3.5 h-3.5" />
              )}
              {isAnalyzing ? "Đang đối chiếu..." : "Nghiên cứu tài liệu"}
            </button>
          </div>
        </div>

        {/* Mobile compact nav row */}
        <nav
          aria-label="Điều hướng di động"
          className="md:hidden border-t border-slate-100 px-3 flex items-center justify-between overflow-x-auto"
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-2.5 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  active
                    ? "border-[#0F4C5C] text-[#0F4C5C] font-semibold"
                    : "border-transparent text-slate-600"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10">
        {bootError && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900">
            {bootError}
          </div>
        )}

        {configStatus && !configStatus.configured && (
          <div className="mb-6 p-5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1 text-sm">
                <p className="font-semibold">
                  Chưa cấu hình biến môi trường GEMINI_API_KEY trên máy chủ
                </p>
                <p className="text-amber-900/90 leading-relaxed">
                  {configStatus.message} Khóa API chỉ được lưu ở phía máy chủ để đảm bảo
                  an toàn bảo mật.
                </p>
              </div>
            </div>
            <ol className="list-decimal list-inside text-xs text-amber-900/90 space-y-1 pl-8">
              <li>
                Tạo khóa API tại Google AI Studio (nút liên kết bên dưới).
              </li>
              <li>
                Trên <strong>Vercel</strong>: mở <strong>Project Settings → Environment Variables</strong>,
                thêm biến <code className="px-1 py-0.5 bg-amber-100 rounded font-mono">GEMINI_API_KEY</code> (không dùng tiền tố <code className="px-1 py-0.5 bg-amber-100 rounded font-mono">VITE_</code>), chọn Production/Preview rồi nhấn <strong>Redeploy</strong>.
              </li>
              <li>
                Trên môi trường cục bộ / AI Studio: thêm <code className="px-1 py-0.5 bg-amber-100 rounded font-mono">GEMINI_API_KEY</code> vào <strong>Secrets</strong> hoặc tệp <code className="px-1 py-0.5 bg-amber-100 rounded font-mono">.env</code>.
              </li>
            </ol>
            <div className="flex flex-wrap items-center gap-3 pl-8 pt-1">
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-800 hover:bg-amber-900 rounded-lg transition-colors"
              >
                Lấy Gemini API Key
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={checkConfigStatus}
                disabled={isCheckingConfig}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {isCheckingConfig ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Kiểm tra lại cấu hình
              </button>
            </div>
          </div>
        )}

        {activeTab === "overview" && (
          <OverviewSection
            session={session}
            isLoadingSample={isLoadingSample}
            onNavigate={setActiveTab}
            onLoadSample={handleLoadSample}
            onStartAnalyze={handleStartAnalyze}
          />
        )}

        {activeTab === "upload" && (
          <UploadWorkspace
            session={session}
            isUploading={isUploading}
            uploadNotice={uploadNotice}
            isAnalyzing={isAnalyzing}
            progress={progress}
            analysisError={analysisError}
            isLoadingSample={isLoadingSample}
            onUploadFiles={handleUploadFiles}
            onRemoveDoc={handleRemoveDoc}
            onReorderLessons={handleReorderLessons}
            onStartAnalyze={handleStartAnalyze}
            onLoadSample={handleLoadSample}
            onClearSession={handleClearSession}
          />
        )}

        {activeTab === "compare" && (
          <ComparisonWorkspace
            session={session}
            onUpdateItem={handleUpdateItem}
            onBulkAction={handleBulkAction}
            onRewriteItem={handleRewriteItem}
            onRewriteAllUnverified={handleRewriteAllUnverified}
            onGoToUpload={() => setActiveTab("upload")}
            onGoToExport={() => setActiveTab("export")}
          />
        )}

        {activeTab === "export" && (
          <VerificationExportView
            session={session}
            isReverifying={isReverifying}
            onReverify={handleReverify}
            onGoToCompare={() => setActiveTab("compare")}
            onGoToUpload={() => setActiveTab("upload")}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH</span>
          <span>
            Xử lý tạm thời trong bộ nhớ phiên · Bảo toàn cấu trúc tài liệu Word gốc
          </span>
        </div>
      </footer>
    </div>
  );
}
