import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Edit3,
  FilePlus2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  AnalysisSessionSnapshot,
  ChangeStatus,
  ComparisonItem,
  DecisionState,
} from "../types.ts";
import { getDecisionLabel, getStatusLabel } from "../lib/format.ts";

interface ComparisonWorkspaceProps {
  session: AnalysisSessionSnapshot;
  onUpdateItem: (
    itemId: string,
    payload: { decision?: DecisionState; teacherEditedSnippet?: string }
  ) => Promise<void>;
  onBulkAction: (
    action: "accept_all_sourced" | "reject_all_pending" | "reset_pending"
  ) => Promise<void>;
  onRewriteItem: (
    itemId: string,
    supplementaryNote?: string
  ) => Promise<{ ok: boolean; outcome?: string; message?: string; error?: string }>;
  onRewriteAllUnverified: () => Promise<{
    ok: boolean;
    message?: string;
    error?: string;
  }>;
  onGoToUpload: () => void;
  onGoToExport: () => void;
}

type StatusFilter = "all" | "changed_only" | ChangeStatus;

export function ComparisonWorkspace({
  session,
  onUpdateItem,
  onBulkAction,
  onRewriteItem,
  onRewriteAllUnverified,
  onGoToUpload,
  onGoToExport,
}: ComparisonWorkspaceProps) {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [lessonFilter, setLessonFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [showFacts, setShowFacts] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rewritingId, setRewritingId] = useState<string | null>(null);
  const [rewriteAllBusy, setRewriteAllBusy] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [rewriteModalItem, setRewriteModalItem] = useState<ComparisonItem | null>(null);
  const [supplementaryNote, setSupplementaryNote] = useState("");
  const [rewriteBanner, setRewriteBanner] = useState<{
    type: "ok" | "warning" | "error";
    text: string;
  } | null>(null);

  const counts = useMemo(() => {
    const items = session.comparisons;
    return {
      all: items.length,
      changed_only: items.filter(
        (c) => c.status === "updated" || c.status === "replace_suggested"
      ).length,
      updated: items.filter((c) => c.status === "updated").length,
      replace_suggested: items.filter((c) => c.status === "replace_suggested").length,
      unverified: items.filter((c) => c.status === "unverified").length,
      unchanged: items.filter((c) => c.status === "unchanged").length,
    };
  }, [session.comparisons]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return session.comparisons.filter((c) => {
      if (lessonFilter !== "all" && c.lessonId !== lessonFilter) return false;
      if (filter === "changed_only") {
        if (c.status !== "updated" && c.status !== "replace_suggested") return false;
      } else if (filter !== "all" && c.status !== filter) {
        return false;
      }
      if (q) {
        const hay = [
          c.locationLabel,
          c.oldSnippet,
          c.newSnippet,
          c.teacherEditedSnippet ?? "",
          c.sourceFile,
          c.sourceLocation,
          c.changeType,
          c.reason,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [session.comparisons, filter, lessonFilter, query]);

  const startEdit = (item: ComparisonItem) => {
    setEditingId(item.id);
    setEditValue(item.teacherEditedSnippet ?? item.newSnippet);
  };

  const saveEdit = async (itemId: string) => {
    setBusyId(itemId);
    try {
      await onUpdateItem(itemId, {
        decision: "edited",
        teacherEditedSnippet: editValue,
      });
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const decide = async (itemId: string, decision: DecisionState) => {
    setBusyId(itemId);
    try {
      await onUpdateItem(itemId, { decision });
    } finally {
      setBusyId(null);
    }
  };

  const runBulk = async (
    action: "accept_all_sourced" | "reject_all_pending" | "reset_pending"
  ) => {
    setBulkBusy(true);
    try {
      await onBulkAction(action);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRewriteSingle = async (itemId: string, note?: string) => {
    setRewritingId(itemId);
    setRewriteBanner(null);
    try {
      const res = await onRewriteItem(itemId, note);
      if (!res.ok) {
        setRewriteBanner({ type: "error", text: res.error || "Không thể viết lại." });
      } else {
        setRewriteBanner({
          type: res.outcome === "rewritten_verified" ? "ok" : "warning",
          text: res.message || "Đã hoàn tất rà soát lại.",
        });
        setRewriteModalItem(null);
        setSupplementaryNote("");
      }
    } finally {
      setRewritingId(null);
    }
  };

  const handleRewriteAll = async () => {
    setRewriteAllBusy(true);
    setRewriteBanner(null);
    try {
      const res = await onRewriteAllUnverified();
      if (!res.ok) {
        setRewriteBanner({
          type: "error",
          text: res.error || "Không thể xử lý hàng loạt.",
        });
      } else {
        setRewriteBanner({
          type: "ok",
          text: res.message || "Đã hoàn tất rà soát các mục chưa đủ căn cứ.",
        });
      }
    } finally {
      setRewriteAllBusy(false);
    }
  };

  if (session.comparisons.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
        <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900">
            Chưa có dữ liệu đối chiếu
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Vui lòng tải lên giáo án cũ cùng sách giáo khoa mới hoặc tài liệu địa giới
            hành chính, sau đó nhấn{" "}
            <span className="font-medium">NGHIÊN CỨU VÀ ĐỐI CHIẾU TÀI LIỆU</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToUpload}
          className="inline-flex items-center px-5 py-2.5 text-sm font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer"
        >
          Đi đến trang tải tài liệu
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            So sánh trước và sau cập nhật
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Kiểm tra nguồn trích dẫn, chỉnh sửa nội dung đề xuất, chấp nhận hoặc từ chối
            từng thay đổi trước khi xuất file Word.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {counts.unverified > 0 && (
            <button
              type="button"
              disabled={rewriteAllBusy || rewritingId !== null}
              onClick={handleRewriteAll}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-amber-950 bg-amber-100 border border-amber-300 hover:bg-amber-200/80 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {rewriteAllBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {rewriteAllBusy
                ? "Đang rà soát & viết lại..."
                : `AI sửa mục chưa đủ căn cứ (${counts.unverified})`}
            </button>
          )}
          <button
            type="button"
            disabled={bulkBusy || counts.changed_only === 0}
            onClick={() => runBulk("accept_all_sourced")}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Chấp nhận tất cả mục có căn cứ
          </button>
          <button
            type="button"
            disabled={bulkBusy || counts.changed_only === 0}
            onClick={() => runBulk("reset_pending")}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Đặt lại chờ duyệt
          </button>
          <button
            type="button"
            onClick={onGoToExport}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#0F4C5C] bg-[#0F4C5C]/8 hover:bg-[#0F4C5C]/15 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            Sang bước Kiểm tra & Xuất
          </button>
        </div>
      </div>

      {rewriteBanner && (
        <div
          className={`flex items-start gap-2.5 p-4 rounded-xl border text-xs font-medium ${
            rewriteBanner.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : rewriteBanner.type === "warning"
                ? "bg-amber-50 border-amber-200 text-amber-950"
                : "bg-red-50 border-red-200 text-red-900"
          }`}
        >
          {rewriteBanner.type === "ok" ? (
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-relaxed">{rewriteBanner.text}</span>
          <button
            type="button"
            onClick={() => setRewriteBanner(null)}
            className="text-current/70 hover:text-current cursor-pointer"
            aria-label="Đóng thông báo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter legend & controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Interactive segmented filter tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ["all", `Tất cả (${counts.all})`],
                ["changed_only", `Đã thay đổi (${counts.changed_only})`],
                ["unverified", `Chưa đủ căn cứ (${counts.unverified})`],
                ["unchanged", `Giữ nguyên (${counts.unchanged})`],
              ] as Array<[StatusFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  filter === key
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {session.lessons.length > 1 && (
              <select
                value={lessonFilter}
                onChange={(e) => setLessonFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C5C]/30"
              >
                <option value="all">Tất cả giáo án ({session.lessons.length})</option>
                {session.lessons.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}

            <div className="relative min-w-[220px] flex-1 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm địa danh, số liệu, trang..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C5C]/30"
              />
            </div>
          </div>
        </div>

        {/* Explicit color key (dual-coded text + swatch) */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-2 border-t border-slate-100 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#FEF2F2] border border-[#DC2626]/40" />
            Đỏ: Nội dung cũ đã thay đổi
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#F0FDF4] border border-[#16A34A]/40" />
            Xanh lá: Nội dung mới cập nhật
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#FEFCE8] border border-[#CA8A04]/40" />
            Vàng: Cần giáo viên xác minh
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#F1F5F9] border border-[#64748B]/40" />
            Xám: Nội dung giữ nguyên
          </span>
        </div>
      </div>

      {/* Main comparison table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[980px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                <th className="py-3.5 px-3 text-center w-12">STT</th>
                <th className="py-3.5 px-4 w-[18%]">Vị trí trong giáo án</th>
                <th className="py-3.5 px-4 w-[20%]">Nội dung cũ</th>
                <th className="py-3.5 px-4 w-[21%]">Nội dung mới</th>
                <th className="py-3.5 px-4 w-[21%]">Nguồn căn cứ</th>
                <th className="py-3.5 px-4 w-[15%]">Trạng thái & Duyệt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs align-top">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    Không có mục nào khớp với bộ lọc hiện tại.
                  </td>
                </tr>
              ) : (
                filtered.map((item, idx) => {
                  const isChanged =
                    item.status === "updated" || item.status === "replace_suggested";
                  const isUnverified = item.status === "unverified";
                  const isEditing = editingId === item.id;
                  const displayedNew = item.teacherEditedSnippet ?? item.newSnippet;

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/60 transition-colors"
                    >
                      <td className="py-4 px-3 text-center font-mono tabular-nums text-slate-500">
                        {idx + 1}
                      </td>

                      <td className="py-4 px-4 space-y-1">
                        <p className="font-semibold text-slate-900 leading-snug">
                          {item.locationLabel}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate max-w-[210px]" title={item.lessonName}>
                          {item.lessonName}
                        </p>
                        <p className="text-[11px] text-slate-500">{item.changeType}</p>
                        {!item.verifiedInParagraph && isChanged && (
                          <p className="text-[11px] text-amber-700 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            Cần rà soát vị trí
                          </p>
                        )}
                      </td>

                      {/* OLD CONTENT */}
                      <td
                        className={`py-4 px-4 leading-relaxed ${
                          isChanged
                            ? "bg-[#FEF2F2]/75 text-[#991B1B]"
                            : isUnverified
                              ? "bg-[#FEFCE8]/45 text-slate-800"
                              : "bg-[#F8FAFC] text-[#475569]"
                        }`}
                      >
                        <p className={isChanged ? "font-medium" : ""}>{item.oldSnippet}</p>
                      </td>

                      {/* NEW CONTENT */}
                      <td
                        className={`py-4 px-4 leading-relaxed ${
                          isChanged
                            ? "bg-[#F0FDF4]/80 text-[#166534]"
                            : isUnverified
                              ? "bg-[#FEFCE8]/80 text-[#92400E]"
                              : "bg-[#F8FAFC] text-[#475569]"
                        }`}
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              rows={3}
                              className="w-full p-2 text-xs bg-white text-slate-900 border border-[#0F4C5C]/40 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C5C]/30"
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => saveEdit(item.id)}
                                className="px-2.5 py-1 text-[11px] font-semibold bg-[#0F4C5C] text-white rounded hover:bg-[#0B3945] cursor-pointer"
                              >
                                Lưu chỉnh sửa
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="px-2.5 py-1 text-[11px] text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        ) : isUnverified ? (
                          <div className="space-y-1.5">
                            <p className="font-semibold">CHƯA CÓ CĂN CỨ CẬP NHẬT</p>
                            <p className="text-[11px] text-amber-800/90">
                              Giữ nguyên nội dung cũ để giáo viên xác minh.
                            </p>
                            {item.rewriteAudit?.missingEvidenceHint && (
                              <p className="text-[11px] text-amber-900 bg-amber-100/70 rounded p-2 leading-relaxed">
                                <span className="font-semibold">Cần bổ sung:</span>{" "}
                                {item.rewriteAudit.missingEvidenceHint}
                              </p>
                            )}
                          </div>
                        ) : item.status === "unchanged" ? (
                          <p>Không thay đổi (khớp với tài liệu nguồn)</p>
                        ) : (
                          <div className="space-y-1.5">
                            <p className="font-semibold">{displayedNew}</p>
                            {item.teacherEditedSnippet && (
                              <p className="text-[11px] text-[#0F4C5C]">
                                (Đã được giáo viên chỉnh sửa)
                              </p>
                            )}
                            {item.rewriteAudit && (
                              <div
                                className={`text-[11px] leading-snug pt-1 border-t ${
                                  item.rewriteAudit.outcome === "rewritten_verified"
                                    ? "border-emerald-200/70 text-emerald-800"
                                    : "border-amber-200 text-amber-900"
                                }`}
                              >
                                <p className="font-semibold inline-flex items-center gap-1">
                                  {item.rewriteAudit.outcome === "rewritten_verified" ? (
                                    <ShieldCheck className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                  )}
                                  {item.rewriteAudit.outcome === "rewritten_verified"
                                    ? "AI viết lại theo SGK · Đạt kiểm định"
                                    : "AI viết lại · Cần lưu ý kiểm tra"}
                                </p>
                                <p className="mt-0.5">{item.rewriteAudit.auditNote}</p>
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* SOURCE CITATION */}
                      <td className="py-4 px-4 space-y-1 text-slate-700 leading-relaxed">
                        {item.sourceFile || item.sourceLocation ? (
                          <>
                            <p className="font-medium text-slate-900">
                              {item.sourceFile || "Tài liệu nguồn"}
                            </p>
                            {item.sourceLocation && (
                              <p className="text-[11px] text-[#0F4C5C] font-medium">
                                {item.sourceLocation}
                              </p>
                            )}
                            {item.sourceQuote && (
                              <p className="text-[11px] text-slate-600 italic">
                                “{item.sourceQuote}”
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-[11px] text-amber-800">
                            Không tìm thấy trích dẫn tương ứng trong tài liệu tải lên.
                          </p>
                        )}
                        <p className="text-[11px] text-slate-500 pt-0.5">{item.reason}</p>
                      </td>

                      {/* STATUS & TEACHER ACTIONS */}
                      <td className="py-4 px-4 space-y-2.5">
                        <div className="space-y-0.5">
                          <p
                            className={`font-semibold ${
                              isChanged
                                ? "text-[#15803D]"
                                : isUnverified
                                  ? "text-[#A16207]"
                                  : "text-[#475569]"
                            }`}
                          >
                            {getStatusLabel(item.status)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {isChanged || isUnverified
                              ? getDecisionLabel(item.decision)
                              : "Tự động giữ nguyên"}
                          </p>
                        </div>

                        {isChanged && (
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => decide(item.id, "accepted")}
                              title="Chấp nhận"
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                                item.decision === "accepted"
                                  ? "bg-[#15803D] text-white border-[#15803D]"
                                  : "bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300"
                              }`}
                            >
                              <Check className="w-3 h-3" />
                              Duyệt
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => startEdit(item)}
                              title="Chỉnh sửa"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border bg-white text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => decide(item.id, "rejected")}
                              title="Từ chối"
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                                item.decision === "rejected"
                                  ? "bg-[#B91C1C] text-white border-[#B91C1C]"
                                  : "bg-white text-slate-700 border-slate-200 hover:bg-red-50 hover:text-red-800 hover:border-red-300"
                              }`}
                            >
                              <X className="w-3 h-3" />
                              Bỏ qua
                            </button>
                          </div>
                        )}

                        {isUnverified && (
                          <div className="flex flex-col gap-1.5">
                            <button
                              type="button"
                              disabled={rewritingId !== null || rewriteAllBusy}
                              onClick={() => handleRewriteSingle(item.id)}
                              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded border bg-amber-100 text-amber-950 border-amber-300 hover:bg-amber-200/80 cursor-pointer transition-colors disabled:opacity-60"
                            >
                              {rewritingId === item.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              AI viết lại theo SGK
                            </button>
                            <button
                              type="button"
                              disabled={rewritingId !== null || rewriteAllBusy}
                              onClick={() => {
                                setRewriteModalItem(item);
                                setSupplementaryNote("");
                              }}
                              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded border bg-white text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer transition-colors disabled:opacity-60"
                            >
                              <FilePlus2 className="w-3 h-3" />
                              Bổ sung căn cứ
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Collapsible Extracted Source Facts Ledger */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowFacts((v) => !v)}
          className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Bảng căn cứ trích xuất từ sách giáo khoa & tài liệu địa giới (
              {session.extractedFacts.length} mục)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Toàn bộ số liệu, đơn vị tính, mốc thời gian và địa danh gốc AI đã đọc được
              từ tài liệu tải lên
            </p>
          </div>
          {showFacts ? (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>

        {showFacts && (
          <div className="border-t border-slate-200 overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[780px] text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Nhóm thông tin</th>
                  <th className="py-2.5 px-4">Đối tượng</th>
                  <th className="py-2.5 px-4">Giá trị chính xác</th>
                  <th className="py-2.5 px-4">Mốc thời gian</th>
                  <th className="py-2.5 px-4">Nguồn & Trích dẫn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {session.extractedFacts.map((f) => (
                  <tr key={f.id}>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {f.category}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{f.subject}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#0F4C5C] font-medium">
                      {f.factValue}
                      {f.unit ? ` ${f.unit}` : ""}
                    </td>
                    <td className="py-3 px-4 text-slate-600">{f.timePeriod || "—"}</td>
                    <td className="py-3 px-4 text-slate-600">
                      <p className="font-medium text-slate-800">
                        {f.sourceFile} · {f.sourceLocation}
                      </p>
                      <p className="italic text-[11px] text-slate-500 mt-0.5">
                        “{f.verbatimQuote}”
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Remediation modal for unverified items */}
      {rewriteModalItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rewrite-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="rewrite-modal-title"
                  className="text-base font-bold text-slate-900"
                >
                  AI sửa chữa nội dung chưa đủ căn cứ
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {rewriteModalItem.lessonName} · {rewriteModalItem.locationLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRewriteModalItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-lg bg-[#FEFCE8] border border-amber-200 space-y-1">
                <p className="font-semibold text-amber-950">Nội dung hiện giữ nguyên:</p>
                <p className="text-amber-900 font-medium">{rewriteModalItem.oldSnippet}</p>
                <p className="text-amber-800/90 pt-1">
                  Ngữ cảnh đoạn văn: “{rewriteModalItem.fullOriginalParagraph}”
                </p>
              </div>

              {rewriteModalItem.rewriteAudit?.missingEvidenceHint && (
                <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 leading-relaxed">
                  <span className="font-semibold">Gợi ý tài liệu còn thiếu:</span>{" "}
                  {rewriteModalItem.rewriteAudit.missingEvidenceHint}
                </p>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="supplementary-sgk-note"
                  className="block font-semibold text-slate-800"
                >
                  Dán đoạn trích chính thức từ SGK hoặc văn bản địa giới (tùy chọn)
                </label>
                <textarea
                  id="supplementary-sgk-note"
                  rows={4}
                  value={supplementaryNote}
                  onChange={(e) => setSupplementaryNote(e.target.value)}
                  placeholder="Ví dụ: Theo SGK Địa lí 12 trang 45, tỉ trọng dịch vụ trong GDP năm 2023 đạt 42,5%..."
                  className="w-full p-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C5C]/30"
                />
                <p className="text-[11px] text-slate-500">
                  Để trống nếu muốn AI quét sâu lại toàn bộ tệp SGK và tài liệu địa giới
                  đã tải lên. AI sẽ tự động kiểm tra trích dẫn nguồn và quét dữ liệu cũ
                  còn sót sau khi viết lại.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setRewriteModalItem(null)}
                disabled={rewritingId === rewriteModalItem.id}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={rewritingId === rewriteModalItem.id}
                onClick={() =>
                  handleRewriteSingle(
                    rewriteModalItem.id,
                    supplementaryNote.trim() || undefined
                  )
                }
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {rewritingId === rewriteModalItem.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Rà soát sâu & viết lại theo căn cứ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
