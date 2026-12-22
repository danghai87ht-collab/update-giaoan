/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from "react";
import { Loader2, SearchCheck } from "lucide-react";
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
import {
  SystemSettingsView,
  type AuthUserPublic,
} from "./components/SystemSettingsView.tsx";

type ActiveTab = "overview" | "upload" | "compare" | "export" | "settings";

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

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [session, setSession] = useState<AnalysisSessionSnapshot>(EMPTY_SESSION);
  const [bootError, setBootError] = useState<string | null>(null);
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
  // Strict in-memory only auth state (NEVER stored in localStorage or sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUserPublic | null>(null);

  const authHeader = useCallback((): Record<string, string> => {
    return authToken ? { Authorization: `Bearer ${authToken}` } : {};
  }, [authToken]);

  const ensureSession = useCallback(async (): Promise<string> => {
    if (session.sessionId) return session.sessionId;
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok) throw new Error("Không thể khởi tạo phiên làm việc.");
    const data = (await res.json()) as AnalysisSessionSnapshot;
    setSession(data);
    return data.sessionId;
  }, [session.sessionId]);

  useEffect(() => {
    let active = true;
    fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Không thể kết nối máy chủ.");
        return (await res.json()) as AnalysisSessionSnapshot;
      })
      .then((data) => {
        if (active) setSession(data);
      })
      .catch((err) => {
        if (active)
          setBootError(err instanceof Error ? err.message : "Lỗi khởi tạo ứng dụng.");
      });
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
      files.forEach((f) => formData.append("files", f));

      const res = await fetch(`/api/session/${sid}/upload`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setUploadNotice({
          type: "error",
          text: data?.error || "Không thể tải tệp lên.",
        });
        return;
      }
      setSession(data);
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
    const res = await fetch(`/api/session/${session.sessionId}/documents/${docId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setSession(await res.json());
    }
  };

  const handleReorderLessons = async (orderIds: string[]) => {
    if (!session.sessionId) return;
    const res = await fetch(`/api/session/${session.sessionId}/lessons/reorder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderIds }),
    });
    if (res.ok) {
      setSession(await res.json());
    }
  };

  const handleLoadSample = async () => {
    setIsLoadingSample(true);
    setUploadNotice(null);
    setAnalysisError(null);
    setProgress(null);
    try {
      const sid = await ensureSession();
      const res = await fetch(`/api/session/${sid}/load-sample`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setUploadNotice({ type: "error", text: data?.error || "Không thể nạp tệp mẫu." });
        return;
      }
      setSession(data);
      setUploadNotice({
        type: "info",
        text: "Đã nạp bộ tệp DOCX mẫu (Giáo án Địa lí 12 + Tài liệu cập nhật đối chiếu). Nhấn “NGHIÊN CỨU VÀ ĐỐI CHIẾU TÀI LIỆU” để chạy phân tích thật bằng Gemini.",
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
      await fetch(`/api/session/${session.sessionId}`, { method: "DELETE" });
    }
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      setSession(await res.json());
    } else {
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
      detail: "Đang gửi yêu cầu phân tích bảo mật tới máy chủ...",
      percent: 5,
    });

    try {
      const sid = await ensureSession();
      const res = await fetch(`/api/session/${sid}/analyze`, {
        method: "POST",
        headers: authHeader(),
      });
      if (!res.ok || !res.body) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || "Không thể bắt đầu phiên nghiên cứu.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const chunk of events) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;
          const evt = JSON.parse(line.slice(6)) as AnalysisProgressEvent;
          setProgress(evt);
          if (evt.type === "complete" && evt.payload) {
            setSession(evt.payload);
            setTimeout(() => setActiveTab("compare"), 450);
          } else if (evt.type === "error") {
            setAnalysisError(evt.error || evt.detail);
          }
        }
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
    const res = await fetch(`/api/session/${session.sessionId}/comparisons/${itemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) setSession(await res.json());
  };

  const handleBulkAction = async (
    action: "accept_all_sourced" | "reject_all_pending" | "reset_pending"
  ) => {
    if (!session.sessionId) return;
    const res = await fetch(`/api/session/${session.sessionId}/comparisons/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) setSession(await res.json());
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
    const res = await fetch(
      `/api/session/${session.sessionId}/comparisons/${itemId}/rewrite`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ supplementaryNote }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error || "Không thể viết lại mục chưa đủ căn cứ.",
      };
    }
    if (data.snapshot) setSession(data.snapshot);
    const outcome = data.updatedItem?.rewriteAudit?.outcome;
    const msg =
      outcome === "rewritten_verified"
        ? "Đã viết lại theo SGK, xác minh trích dẫn khớp và không sót dữ liệu cũ."
        : outcome === "rewritten_with_warnings"
          ? "Đã viết lại theo SGK nhưng có lưu ý cần giáo viên rà soát lại."
          : "Đã rà soát sâu tài liệu SGK nhưng vẫn chưa đủ căn cứ — giữ nguyên nội dung cũ.";
    return { ok: true, outcome, message: msg };
  };

  const handleRewriteAllUnverified = async (): Promise<{
    ok: boolean;
    message?: string;
    error?: string;
  }> => {
    if (!session.sessionId) return { ok: false, error: "Phiên chưa sẵn sàng." };
    const res = await fetch(
      `/api/session/${session.sessionId}/comparisons/rewrite-unverified`,
      { method: "POST", headers: authHeader() }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error || "Không thể chạy viết lại hàng loạt.",
      };
    }
    if (data.snapshot) setSession(data.snapshot);
    const s = data.summary;
    return {
      ok: true,
      message: `Đã xử lý ${s.total} mục chưa đủ căn cứ: ${s.rewrittenVerified} đạt kiểm định SGK · ${s.rewrittenWithWarnings} cần lưu ý kiểm tra · ${s.stillInsufficient} vẫn thiếu căn cứ.`,
    };
  };

  const handleReverify = async () => {
    if (!session.sessionId) return;
    setIsReverifying(true);
    try {
      const res = await fetch(`/api/session/${session.sessionId}/reverify`, {
        method: "POST",
      });
      if (res.ok) setSession(await res.json());
    } finally {
      setIsReverifying(false);
    }
  };

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: "overview", label: "Tổng quan" },
    { id: "upload", label: "Tải tài liệu" },
    { id: "compare", label: "Đối chiếu" },
    { id: "export", label: "Kiểm tra & Xuất" },
    { id: "settings", label: "Cài đặt" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A]">
      {/* Strict 3-zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className="text-base font-bold tracking-tight text-[#0F4C5C] whitespace-nowrap shrink-0 cursor-pointer"
          >
            GIÁO ÁN UPDATE AI
          </button>

          {/* Zone 2: Clean single-line text nav links */}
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

          {/* Zone 3: Single primary action */}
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

      {/* Main Content */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10">
        {bootError && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900">
            {bootError}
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

        {activeTab === "settings" && (
          <SystemSettingsView
            authToken={authToken}
            authUser={authUser}
            onAuthChange={(token, user) => {
              setAuthToken(token);
              setAuthUser(user);
            }}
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
