import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type { AnalysisSessionSnapshot, VerificationPassFinding } from "../types.ts";
import { formatDateTimeVi, triggerFileDownload } from "../lib/format.ts";

interface VerificationExportViewProps {
  session: AnalysisSessionSnapshot;
  isReverifying: boolean;
  onReverify: () => Promise<void>;
  onGoToCompare: () => void;
  onGoToUpload: () => void;
}

function PassCard({
  title,
  status,
  checkedCount,
  findings,
}: {
  title: string;
  status: "passed" | "warning" | "issues";
  checkedCount: number;
  findings: VerificationPassFinding[];
}) {
  const statusText =
    status === "passed"
      ? "Đạt · Không phát hiện lỗi"
      : status === "warning"
        ? `Cần kiểm tra (${findings.length})`
        : `Phát hiện cảnh báo (${findings.length})`;
  const colorClass =
    status === "passed"
      ? "text-emerald-700"
      : status === "warning"
        ? "text-amber-700"
        : "text-red-700";

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
          <span className="text-slate-500">Đã quét {checkedCount} vị trí</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className={`font-semibold inline-flex items-center gap-1 ${colorClass}`}>
            {status === "passed" ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5" />
            )}
            {statusText}
          </span>
        </div>
      </div>

      {findings.length > 0 && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100 pt-2">
          {findings.map((f, idx) => (
            <li key={idx} className="py-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-slate-500">
                <span className="font-semibold text-slate-800">{f.lessonName}</span>
                <span aria-hidden="true">·</span>
                <span>{f.locationLabel}</span>
              </div>
              <p
                className={`font-medium ${
                  f.severity === "error"
                    ? "text-red-800"
                    : f.severity === "warning"
                      ? "text-amber-900"
                      : "text-slate-800"
                }`}
              >
                {f.message}
              </p>
              <p className="text-slate-600">{f.suggestion}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function VerificationExportView({
  session,
  isReverifying,
  onReverify,
  onGoToCompare,
  onGoToUpload,
}: VerificationExportViewProps) {
  const [downloadStatus, setDownloadStatus] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);
  const [busyExport, setBusyExport] = useState<string | null>(null);

  const handleDownload = async (key: string, url: string, fallbackName: string) => {
    setBusyExport(key);
    setDownloadStatus(null);
    const res = await triggerFileDownload(url, fallbackName);
    setBusyExport(null);
    if (!res.ok) {
      setDownloadStatus({
        type: "error",
        text: res.error || "Xuất tệp thất bại.",
      });
    } else {
      const extra: string[] = [];
      if (res.appliedChanges !== null && res.appliedChanges !== undefined) {
        extra.push(`Đã cập nhật ${res.appliedChanges} vị trí đã duyệt`);
      }
      if (res.preservedOriginal === "true") {
        extra.push("giữ nguyên định dạng XML Word gốc");
      }
      setDownloadStatus({
        type: "ok",
        text: `Đã tải xuống tệp thành công${extra.length ? ` (${extra.join(", ")})` : ""}.`,
      });
    }
  };

  if (!session.verification) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
        <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900">
            Chưa có báo cáo kiểm tra 3 lượt
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Hãy hoàn thành bước tải tài liệu và chạy đối chiếu để hệ thống kiểm tra độ
            chính xác 3 lượt và mở khóa xuất file Word/Excel.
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

  const v = session.verification;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Kiểm tra độ chính xác & Xuất giáo án
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Lần kiểm tra gần nhất: {formatDateTimeVi(v.verifiedAt)}
          </p>
        </div>

        <button
          type="button"
          onClick={onReverify}
          disabled={isReverifying}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          {isReverifying ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          Chạy lại kiểm tra 3 lượt
        </button>
      </div>

      {/* Completion status banner — strictly never claims 100% if items remain */}
      <section
        className={`rounded-xl border p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          v.isFullyVerified
            ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
            : "bg-amber-50/80 border-amber-200 text-amber-950"
        }`}
      >
        <div className="flex items-start gap-3">
          {v.isFullyVerified ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <h2 className="text-sm font-bold">
              {v.isFullyVerified
                ? "Hoàn tất 100% — Toàn bộ các lượt kiểm tra đều đạt"
                : "Chưa đạt hoàn thành 100% — Vẫn còn nội dung cần giáo viên xác minh"}
            </h2>
            <p className="text-xs leading-relaxed opacity-90">
              {v.isFullyVerified
                ? "Không còn địa danh cũ, số liệu cũ mâu thuẫn hay mục chờ duyệt."
                : v.completionBlockReason}
            </p>
          </div>
        </div>

        {!v.isFullyVerified && (
          <button
            type="button"
            onClick={onGoToCompare}
            className="px-4 py-2 text-xs font-semibold bg-amber-800 text-white hover:bg-amber-900 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Quay lại duyệt bảng đối chiếu
          </button>
        )}
      </section>

      {/* Required 6 metrics */}
      <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 bg-white border border-slate-200 rounded-xl divide-y md:divide-y-0 md:divide-x divide-slate-200 overflow-hidden">
        {[
          ["Tổng vị trí kiểm tra", v.totalLocationsChecked, "text-slate-900"],
          ["Cần cập nhật", v.totalNeedsUpdate, "text-red-700"],
          ["Đã cập nhật (đã duyệt)", v.totalUpdated, "text-emerald-700"],
          ["Giữ nguyên", v.totalUnchanged, "text-slate-700"],
          ["Chưa đủ căn cứ", v.totalUnverified, "text-amber-700"],
          ["Cần GV xác nhận", v.totalPendingReview, "text-amber-700"],
        ].map(([label, num, cls]) => (
          <div key={String(label)} className="p-5">
            <p className="text-xs text-slate-500 leading-snug">{label}</p>
            <p className={`text-2xl font-bold tabular-nums mt-1.5 ${cls}`}>{num}</p>
          </div>
        ))}
      </section>

      {/* Safeguards explaining how SGK accuracy & zero stale data are enforced */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Cơ chế đảm bảo khớp SGK và không còn dữ liệu cũ
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs text-slate-600 leading-relaxed">
          <div className="space-y-1">
            <p className="font-semibold text-slate-900">1. Trích dẫn nguyên văn bắt buộc</p>
            <p>
              Mọi đề xuất cập nhật hay AI viết lại đều phải đính kèm tên tệp, số trang/bảng
              và trích dẫn thật được máy chủ kiểm tra lại trong tài liệu SGK tải lên.
            </p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-slate-900">2. Chặn tuyệt đối bịa số liệu</p>
            <p>
              Nếu SGK không có bằng chứng cho một mục, AI giữ nguyên và nêu rõ cần bổ sung
              trang/bảng nào — không lấy số liệu từ trí nhớ hay tự làm tròn.
            </p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-slate-900">3. Quét chéo dữ liệu cũ (chuẩn hóa)</p>
            <p>
              Cả bản viết lại và toàn bộ giáo án đều được quét tự động để phát hiện địa
              danh cũ, số liệu cũ còn sót lại (không phân biệt hoa/thường hay khoảng trắng).
            </p>
          </div>
          <div className="space-y-1">
            <p className="font-semibold text-slate-900">4. Giáo viên duyệt trước khi xuất</p>
            <p>
              Mọi chỉnh sửa chỉ ghi vào file Word gốc sau khi giáo viên nhấn{" "}
              <span className="font-medium text-slate-800">Duyệt</span> và hệ thống không
              báo hoàn tất 100% khi còn mục chưa xác minh.
            </p>
          </div>
        </div>
      </section>

      {/* Export Center */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 md:p-8 space-y-6">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900">Phân hệ xuất file</h2>
          <p className="text-xs text-slate-600">
            Xuất trực tiếp giáo án Word gốc giữ nguyên phông chữ, cỡ chữ, bảng biểu,
            header/footer, hình ảnh và bố cục trang A4.
          </p>
        </div>

        {downloadStatus && (
          <div
            className={`p-3.5 rounded-lg border text-xs font-medium ${
              downloadStatus.type === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-900"
            }`}
          >
            {downloadStatus.text}
          </div>
        )}

        {/* Per-lesson Word exports */}
        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-slate-700">
            1. Giáo án Word sau cập nhật (.docx)
          </h3>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {session.lessons.map((lesson) => (
              <div
                key={lesson.id}
                className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {lesson.name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {lesson.wordPreservationReady
                      ? "Bảo toàn trực tiếp XML Word gốc (phông, bảng, header/footer, A4)"
                      : "Tệp gốc không phải DOCX — sẽ tái tạo sang Word A4 chuẩn"}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyExport !== null}
                    onClick={() =>
                      handleDownload(
                        `clean-${lesson.id}`,
                        `/api/session/${session.sessionId}/export/lesson/${lesson.id}?mode=clean`,
                        `${lesson.name.replace(/\.[^.]+$/, "")}_Hoan_chinh.docx`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    {busyExport === `clean-${lesson.id}` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    BẢN HOÀN CHỈNH (.docx)
                  </button>
                  <button
                    type="button"
                    disabled={busyExport !== null}
                    onClick={() =>
                      handleDownload(
                        `tracked-${lesson.id}`,
                        `/api/session/${session.sessionId}/export/lesson/${lesson.id}?mode=tracked`,
                        `${lesson.name.replace(/\.[^.]+$/, "")}_Theo_doi_thay_doi.docx`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0F4C5C] bg-white border border-[#0F4C5C]/40 hover:bg-[#0F4C5C]/5 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    {busyExport === `tracked-${lesson.id}` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    BẢN THEO DÕI THAY ĐỔI (.docx)
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Reports & Unverified lists */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <button
            type="button"
            disabled={busyExport !== null}
            onClick={() =>
              handleDownload(
                "report-docx",
                `/api/session/${session.sessionId}/export/report`,
                "Bao_cao_doi_chieu_giao_an.docx"
              )
            }
            className="text-left p-5 rounded-xl border border-slate-200 hover:border-[#0F4C5C]/50 hover:bg-slate-50 transition-colors cursor-pointer space-y-2 disabled:opacity-60"
          >
            <FileText className="w-5 h-5 text-[#0F4C5C]" />
            <p className="text-sm font-semibold text-slate-900">
              2. Báo cáo đối chiếu trước & sau (.docx)
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              Bảng đối chiếu khổ ngang A4 đầy đủ trích dẫn nguồn, màu phân loại và kết
              quả kiểm tra 3 lượt.
            </p>
          </button>

          <button
            type="button"
            disabled={busyExport !== null}
            onClick={() =>
              handleDownload(
                "unverified-docx",
                `/api/session/${session.sessionId}/export/unverified?format=docx`,
                "Danh_sach_chua_du_can_cu.docx"
              )
            }
            className="text-left p-5 rounded-xl border border-slate-200 hover:border-amber-500/60 hover:bg-amber-50/40 transition-colors cursor-pointer space-y-2 disabled:opacity-60"
          >
            <FileText className="w-5 h-5 text-amber-700" />
            <p className="text-sm font-semibold text-slate-900">
              3. Danh sách chưa đủ căn cứ (.docx)
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              Tổng hợp {v.totalUnverified} mục thiếu căn cứ cần giáo viên tra cứu thêm
              bằng văn bản Word.
            </p>
          </button>

          <button
            type="button"
            disabled={busyExport !== null}
            onClick={() =>
              handleDownload(
                "unverified-xlsx",
                `/api/session/${session.sessionId}/export/unverified?format=xlsx`,
                "Danh_sach_chua_du_can_cu.xlsx"
              )
            }
            className="text-left p-5 rounded-xl border border-slate-200 hover:border-emerald-600/60 hover:bg-emerald-50/40 transition-colors cursor-pointer space-y-2 disabled:opacity-60"
          >
            <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
            <p className="text-sm font-semibold text-slate-900">
              3. Danh sách chưa đủ căn cứ (.xlsx)
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              Bảng tính Excel gồm sheet mục chưa đủ căn cứ và sheet toàn bộ lịch sử đối
              chiếu để lưu trữ nội bộ.
            </p>
          </button>
        </div>
      </section>

      {/* 3-Pass Verification Detail */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Chi tiết 3 lượt kiểm tra độ chính xác
        </h2>
        <PassCard
          title={v.pass1Title}
          status={v.pass1Status}
          checkedCount={v.pass1CheckedCount}
          findings={v.pass1Findings}
        />
        <PassCard
          title={v.pass2Title}
          status={v.pass2Status}
          checkedCount={v.pass2CheckedCount}
          findings={v.pass2Findings}
        />
        <PassCard
          title={v.pass3Title}
          status={v.pass3Status}
          checkedCount={v.pass3CheckedCount}
          findings={v.pass3Findings}
        />
      </section>
    </div>
  );
}
