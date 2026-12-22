import {
  ArrowRight,
  BookOpen,
  FileCheck2,
  FileText,
  Landmark,
  ShieldCheck,
  Upload,
} from "lucide-react";
import type { AnalysisSessionSnapshot } from "../types.ts";

interface OverviewSectionProps {
  session: AnalysisSessionSnapshot;
  isLoadingSample: boolean;
  onNavigate: (tab: "overview" | "upload" | "compare" | "export") => void;
  onLoadSample: () => void;
  onStartAnalyze: () => void;
}

export function OverviewSection({
  session,
  isLoadingSample,
  onNavigate,
  onLoadSample,
  onStartAnalyze,
}: OverviewSectionProps) {
  const references = Array.isArray(session?.references) ? session.references : [];
  const lessons = Array.isArray(session?.lessons) ? session.lessons : [];
  const comparisons = Array.isArray(session?.comparisons) ? session.comparisons : [];
  const textbookCount = references.filter((d) => d.category === "textbook").length;
  const adminCount = references.filter((d) => d.category === "admin").length;
  const changedCount = comparisons.filter(
    (c) => c.status === "updated" || c.status === "replace_suggested"
  ).length;
  const canAnalyze = lessons.length > 0 && references.length > 0;

  return (
    <div className="space-y-10">
      {/* Hero section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-8 md:p-10 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <p className="text-xs font-medium tracking-wide text-[#0F4C5C]">
              Công cụ cập nhật kế hoạch bài dạy phổ thông Việt Nam
            </p>
            <h1 className="text-3xl md:text-[2.45rem] font-bold tracking-tight text-slate-900 leading-[1.18] text-balance">
              GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH
            </h1>
            <p className="text-[15px] leading-relaxed text-slate-600 max-w-2xl">
              Đối chiếu chính xác giáo án cũ với sách giáo khoa mới và văn bản điều chỉnh
              địa giới hành chính Việt Nam. Giữ nguyên cấu trúc, bảng biểu, tiêu đề, định
              dạng Word gốc và chỉ cập nhật những thông tin thực sự có căn cứ.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate("upload")}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F4C5C]/40"
            >
              <Upload className="w-4 h-4" />
              Bắt đầu tải tài liệu
            </button>
            <button
              type="button"
              onClick={onLoadSample}
              disabled={isLoadingSample}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <FileText className="w-4 h-4" />
              {isLoadingSample ? "Đang nạp bộ tệp DOCX mẫu..." : "Nạp bộ tệp DOCX mẫu"}
            </button>
            {canAnalyze && (
              <button
                type="button"
                onClick={onStartAnalyze}
                className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium text-[#0F4C5C] hover:bg-[#0F4C5C]/5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Nghiên cứu ngay
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Right: Structured principles panel */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between gap-6">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Nguyên tắc cập nhật bắt buộc
            </h2>
            <p className="text-xs text-slate-500">
              Áp dụng xuyên suốt mọi lượt đối chiếu và xuất file Word
            </p>
          </div>

          <ul className="space-y-4 text-sm text-slate-700">
            <li className="pb-4 border-b border-slate-100">
              <p className="font-semibold text-slate-900">01. Bảo toàn tuyệt đối giáo án gốc</p>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Không thay đổi tên bài, thứ tự mục, số lượng hoạt động, cấu trúc bảng biểu,
                phông chữ, cỡ chữ, căn lề, header, footer hay bố cục trang A4.
              </p>
            </li>
            <li className="pb-4 border-b border-slate-100">
              <p className="font-semibold text-slate-900">02. Số liệu có nguồn trích dẫn</p>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Lấy đúng số liệu, đơn vị tính và mốc thời gian từ tài liệu tải lên. Không
                tự làm tròn, không tự tính toán lại và không dùng số liệu từ trí nhớ AI.
              </p>
            </li>
            <li>
              <p className="font-semibold text-slate-900">03. Minh bạch khi thiếu căn cứ</p>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Nội dung không có nguồn mới đối chiếu được giữ nguyên và đánh dấu{" "}
                <span className="font-medium text-amber-800">CHƯA CÓ CĂN CỨ CẬP NHẬT</span>{" "}
                để giáo viên xác minh.
              </p>
            </li>
          </ul>
        </div>
      </section>

      {/* Single-row workspace summary metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 overflow-hidden">
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Giáo án cũ đã tải</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
            {session.lessons.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">Ưu tiên DOCX giữ định dạng</p>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">SGK & tài liệu địa giới</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
            {session.references.length}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {textbookCount} sách giáo khoa · {adminCount} văn bản
          </p>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Vị trí phát hiện thay đổi</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
            {changedCount}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {session.extractedFacts.length} căn cứ đã trích xuất
          </p>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Mục cần giáo viên xác minh</p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
            {session.verification
              ? session.verification.totalPendingReview +
                session.verification.totalUnverified
              : 0}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {session.verification
              ? session.verification.isFullyVerified
                ? "Đã xác minh đầy đủ"
                : "Chưa hoàn tất 100%"
              : "Chờ chạy đối chiếu"}
          </p>
        </div>
      </section>

      {/* Functional workflow grid */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-900">Quy trình làm việc</h2>
          <p className="text-xs text-slate-500">Thực hiện tuần tự từ bước 1 đến bước 4</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigate("upload")}
            className="text-left bg-white border border-slate-200 hover:border-[#0F4C5C]/50 rounded-xl p-6 transition-colors cursor-pointer group flex flex-col justify-between gap-5"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F4C5C] flex items-center justify-center">
                <Upload className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs text-slate-500">Bước 1</p>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  Tải giáo án & tài liệu nguồn
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Tải đồng thời nhiều giáo án cũ (DOCX, PDF), sách giáo khoa mới (PDF, DOCX,
                ảnh) và văn bản địa giới hành chính.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F4C5C] group-hover:translate-x-0.5 transition-transform">
              Mở khu vực tải tệp
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("upload")}
            className="text-left bg-white border border-slate-200 hover:border-[#0F4C5C]/50 rounded-xl p-6 transition-colors cursor-pointer group flex flex-col justify-between gap-5"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F4C5C] flex items-center justify-center">
                <BookOpen className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs text-slate-500">Bước 2</p>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  Nghiên cứu & đối chiếu tài liệu
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Đọc văn bản, bảng biểu, bản đồ, chú thích và số liệu từ nguồn mới bằng
                Gemini, sau đó rà soát từng đoạn giáo án cũ.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F4C5C] group-hover:translate-x-0.5 transition-transform">
              Đến màn hình phân tích
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("compare")}
            className="text-left bg-white border border-slate-200 hover:border-[#0F4C5C]/50 rounded-xl p-6 transition-colors cursor-pointer group flex flex-col justify-between gap-5"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F4C5C] flex items-center justify-center">
                <Landmark className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs text-slate-500">Bước 3</p>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  So sánh & duyệt từng thay đổi
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Kiểm tra bảng đối chiếu màu đỏ/xanh/vàng/xám, xem trích dẫn nguồn gốc,
                chỉnh sửa, chấp nhận hoặc từ chối từng mục.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F4C5C] group-hover:translate-x-0.5 transition-transform">
              Mở bảng đối chiếu
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("export")}
            className="text-left bg-white border border-slate-200 hover:border-[#0F4C5C]/50 rounded-xl p-6 transition-colors cursor-pointer group flex flex-col justify-between gap-5"
          >
            <div className="space-y-3">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F4C5C] flex items-center justify-center">
                <FileCheck2 className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs text-slate-500">Bước 4</p>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  Kiểm tra 3 lượt & xuất Word
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Xuất Bản hoàn chỉnh (.docx), Bản theo dõi thay đổi (.docx), báo cáo đối
                chiếu (.docx) và danh sách thiếu căn cứ (.docx/.xlsx).
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F4C5C] group-hover:translate-x-0.5 transition-transform">
              Mở kiểm tra & xuất file
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>
      </section>

      {/* Quiet privacy note */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-slate-200 pt-6 text-xs text-slate-600">
        <div className="flex items-start sm:items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#0F4C5C] shrink-0 mt-0.5 sm:mt-0" />
          <p>
            Tài liệu của giáo viên chỉ được xử lý tạm thời trong bộ nhớ phiên làm việc hiện
            tại, không tự ý lưu trữ hoặc chia sẻ. Khi đóng phiên hoặc nhấn xóa dữ liệu,
            toàn bộ tệp sẽ được giải phóng ngay.
          </p>
        </div>
        <span className="whitespace-nowrap shrink-0 text-slate-500">
          Bảo toàn cấu trúc OOXML gốc
        </span>
      </section>
    </div>
  );
}
