import { useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  FileText,
  Landmark,
  Loader2,
  SearchCheck,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  AnalysisProgressEvent,
  AnalysisSessionSnapshot,
  DocumentCategory,
  UploadedDocumentMeta,
} from "../types.ts";
import { formatBytes } from "../lib/format.ts";

interface UploadWorkspaceProps {
  session: AnalysisSessionSnapshot;
  isUploading: DocumentCategory | null;
  uploadNotice: { type: "error" | "info"; text: string } | null;
  isAnalyzing: boolean;
  progress: AnalysisProgressEvent | null;
  analysisError: string | null;
  isLoadingSample: boolean;
  onUploadFiles: (category: DocumentCategory, files: File[]) => void;
  onRemoveDoc: (docId: string) => void;
  onReorderLessons: (orderIds: string[]) => void;
  onStartAnalyze: () => void;
  onLoadSample: () => void;
  onClearSession: () => void;
}

const STEPS_META = [
  { num: 1, title: "Đọc toàn bộ giáo án cũ & cấu trúc bảng biểu" },
  { num: 2, title: "Đọc sách giáo khoa mới & tài liệu địa giới (kèm OCR ảnh/PDF)" },
  { num: 3, title: "Đối chiếu từng nội dung giáo án cũ với nguồn căn cứ" },
  { num: 4, title: "Phân loại thay đổi, đề xuất thay thế, giữ nguyên & chưa đủ căn cứ" },
  { num: 5, title: "Định vị chính xác XML gốc sẵn sàng cập nhật" },
  { num: 6, title: "Kiểm tra độ chính xác 3 lượt sau cập nhật" },
];

function DropCard({
  category,
  title,
  subtitle,
  accept,
  docs,
  isUploading,
  icon,
  allowReorder,
  onUpload,
  onRemove,
  onMove,
}: {
  category: DocumentCategory;
  title: string;
  subtitle: string;
  accept: string;
  docs: UploadedDocumentMeta[];
  isUploading: boolean;
  icon: React.ReactNode;
  allowReorder?: boolean;
  onUpload: (files: File[]) => void;
  onRemove: (docId: string) => void;
  onMove?: (index: number, dir: -1 | 1) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    onUpload(Array.from(fileList));
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F4C5C] flex items-center justify-center shrink-0">
              {icon}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{subtitle}</p>
            </div>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {docs.length} tệp
          </span>
        </div>

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleFiles(e.dataTransfer.files);
          }}
          disabled={isUploading}
          className={`w-full border border-dashed rounded-lg px-4 py-7 text-center transition-colors cursor-pointer disabled:opacity-60 ${
            dragOver
              ? "border-[#0F4C5C] bg-[#0F4C5C]/5"
              : "border-slate-300 hover:border-[#0F4C5C]/60 hover:bg-slate-50/80"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={accept}
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="flex flex-col items-center gap-2">
            {isUploading ? (
              <Loader2 className="w-5 h-5 text-[#0F4C5C] animate-spin" />
            ) : (
              <Upload className="w-5 h-5 text-slate-400" />
            )}
            <p className="text-sm font-medium text-slate-700">
              {isUploading ? "Đang đọc và phân tích tệp..." : "Kéo thả hoặc nhấn để chọn tệp"}
            </p>
            <p className="text-xs text-slate-500">
              Hỗ trợ tải đồng thời nhiều tệp · Tối đa 25 MB/tệp
            </p>
          </div>
        </button>

        {docs.length > 0 && (
          <ul className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
            {docs.map((doc, idx) => (
              <li key={doc.id} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-medium text-slate-900 truncate" title={doc.name}>
                    {allowReorder ? `${idx + 1}. ` : ""}
                    {doc.name}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                    <span>{doc.format.toUpperCase()}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(doc.size)}</span>
                    {doc.pageEstimate > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>~{doc.pageEstimate} trang</span>
                      </>
                    )}
                    {doc.tableCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{doc.tableCount} bảng</span>
                      </>
                    )}
                    {doc.headerFooterCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{doc.headerFooterCount} header/footer</span>
                      </>
                    )}
                    {doc.ocrUsed && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 font-medium">OCR Gemini</span>
                      </>
                    )}
                    {doc.wordPreservationReady && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-700 font-medium">
                          Giữ định dạng Word gốc
                        </span>
                      </>
                    )}
                  </div>
                  {doc.warnings.length > 0 && (
                    <p className="text-xs text-amber-800 leading-relaxed">
                      {doc.warnings[0]}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {allowReorder && onMove && (
                    <>
                      <button
                        type="button"
                        onClick={() => onMove(idx, -1)}
                        disabled={idx === 0}
                        title="Di chuyển lên"
                        aria-label="Di chuyển lên"
                        className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onMove(idx, 1)}
                        disabled={idx === docs.length - 1}
                        title="Di chuyển xuống"
                        aria-label="Di chuyển xuống"
                        className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemove(doc.id)}
                    title="Gỡ tệp"
                    aria-label="Gỡ tệp"
                    className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function UploadWorkspace({
  session,
  isUploading,
  uploadNotice,
  isAnalyzing,
  progress,
  analysisError,
  isLoadingSample,
  onUploadFiles,
  onRemoveDoc,
  onReorderLessons,
  onStartAnalyze,
  onLoadSample,
  onClearSession,
}: UploadWorkspaceProps) {
  const textbookDocs = session.references.filter((d) => d.category === "textbook");
  const adminDocs = session.references.filter((d) => d.category === "admin");
  const canStart =
    session.lessons.length > 0 && session.references.length > 0 && !isAnalyzing;

  const moveLesson = (idx: number, dir: -1 | 1) => {
    const next = [...session.lessons];
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= next.length) return;
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    onReorderLessons(next.map((d) => d.id));
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Phân hệ tải tài liệu & nghiên cứu bằng AI
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Tải đồng thời giáo án cũ, sách giáo khoa mới và tài liệu địa giới hành chính.
            Giữ nguyên thứ tự các bài, tiết và chủ đề khi xử lý.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onLoadSample}
            disabled={isLoadingSample || isAnalyzing}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" />
            {isLoadingSample ? "Đang nạp mẫu..." : "Nạp bộ tệp DOCX mẫu"}
          </button>
          {(session.lessons.length > 0 || session.references.length > 0) && (
            <button
              type="button"
              onClick={onClearSession}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa dữ liệu phiên
            </button>
          )}
        </div>
      </div>

      {uploadNotice && (
        <div
          className={`flex items-start gap-3 p-4 rounded-xl border text-sm ${
            uploadNotice.type === "error"
              ? "bg-red-50 border-red-200 text-red-900"
              : "bg-sky-50 border-sky-200 text-sky-900"
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <p>{uploadNotice.text}</p>
        </div>
      )}

      {/* 3 upload panels */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        <DropCard
          category="lesson"
          title="A. Giáo án cũ"
          subtitle="Ưu tiên định dạng .DOCX để bảo toàn 100% phông chữ, bảng biểu, hình ảnh, header/footer và khổ A4. Hỗ trợ .PDF."
          accept=".docx,.pdf,.txt,.md"
          docs={session.lessons}
          isUploading={isUploading === "lesson"}
          icon={<FileText className="w-4 h-4" />}
          allowReorder
          onUpload={(files) => onUploadFiles("lesson", files)}
          onRemove={onRemoveDoc}
          onMove={moveLesson}
        />

        <DropCard
          category="textbook"
          title="B. Sách giáo khoa mới"
          subtitle="Hỗ trợ PDF, DOCX và hình ảnh (JPG, PNG, WebP). AI đọc được văn bản, bảng biểu, bản đồ, chú thích và số liệu."
          accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt,.md"
          docs={textbookDocs}
          isUploading={isUploading === "textbook"}
          icon={<BookOpen className="w-4 h-4" />}
          onUpload={(files) => onUploadFiles("textbook", files)}
          onRemove={onRemoveDoc}
        />

        <DropCard
          category="admin"
          title="C. Tài liệu địa giới hành chính mới"
          subtitle="Văn bản sắp xếp đơn vị hành chính, danh mục tỉnh/thành phố, xã/phường mới hoặc tài liệu chính thức của cơ quan nhà nước."
          accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt,.md"
          docs={adminDocs}
          isUploading={isUploading === "admin"}
          icon={<Landmark className="w-4 h-4" />}
          onUpload={(files) => onUploadFiles("admin", files)}
          onRemove={onRemoveDoc}
        />
      </div>

      {/* Main Research Action Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 md:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-lg font-semibold text-slate-900">
              Nghiên cứu & đối chiếu tài liệu bằng AI Gemini
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              AI thực hiện tuần tự 6 bước: đọc cấu trúc giáo án cũ, trích xuất dữ liệu
              nguồn chính xác, đối chiếu từng vị trí, phân loại rõ thay đổi/chưa đủ căn
              cứ, định vị XML gốc và kiểm tra độ chính xác 3 lượt.
            </p>
            {!canStart && !isAnalyzing && (
              <p className="text-xs text-amber-800 pt-1">
                Cần tối thiểu 1 giáo án cũ (mục A) và 1 tài liệu nguồn mới (mục B hoặc C)
                để bắt đầu.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onStartAnalyze}
            disabled={!canStart}
            className="inline-flex items-center justify-center gap-2.5 px-7 py-4 text-sm font-bold tracking-wide text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C5C]/40"
          >
            {isAnalyzing ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <SearchCheck className="w-5 h-5" />
            )}
            NGHIÊN CỨU VÀ ĐỐI CHIẾU TÀI LIỆU
          </button>
        </div>

        {/* Live progress / step tracker */}
        {(isAnalyzing || progress || analysisError) && (
          <div className="border-t border-slate-200 pt-6 space-y-5">
            {analysisError && (
              <div className="flex items-start gap-3 p-4 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Không thể hoàn tất phân tích</p>
                  <p className="mt-0.5 text-red-800">{analysisError}</p>
                </div>
              </div>
            )}

            {progress && !analysisError && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {progress.stageLabel}
                  </p>
                  <span className="text-xs font-mono font-medium text-[#0F4C5C] tabular-nums">
                    {progress.percent}%
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0F4C5C] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                  />
                </div>
                <p className="text-xs text-slate-600">{progress.detail}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                  {STEPS_META.map((st) => {
                    const done =
                      progress.type === "complete" || progress.step > st.num;
                    const active =
                      progress.type === "progress" && progress.step === st.num;
                    return (
                      <div
                        key={st.num}
                        className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs ${
                          done
                            ? "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                            : active
                              ? "bg-[#0F4C5C]/5 border-[#0F4C5C]/30 text-[#0F4C5C]"
                              : "bg-slate-50 border-slate-200/80 text-slate-500"
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                        ) : active ? (
                          <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-[#0F4C5C]" />
                        ) : (
                          <span className="w-4 h-4 rounded-full border border-slate-300 flex items-center justify-center text-[10px] tabular-nums shrink-0 mt-0.5">
                            {st.num}
                          </span>
                        )}
                        <span className="leading-snug font-medium">{st.title}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>
            Bảo mật: Khóa API xử lý hoàn toàn trên máy chủ và dữ liệu không được lưu trữ
            dài hạn hay chia sẻ.
          </span>
        </div>
      </section>
    </div>
  );
}
