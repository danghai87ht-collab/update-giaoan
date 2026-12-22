import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Server,
  XCircle,
} from "lucide-react";
import {
  API_BASE_URL,
  API_CONFIG,
  API_CONFIG_ERROR,
  API_MODE,
  API_URL,
} from "../config/api.ts";
import { ApiError } from "../services/apiClient.ts";
import {
  checkServer,
  getDiagnostics,
  testAIProvider,
  type DiagnosticServiceItem,
} from "../services/aiService.ts";

const STATUS_STYLE: Record<
  DiagnosticServiceItem["status"],
  { label: string; color: string }
> = {
  ok: { label: "Hoạt động", color: "text-emerald-700" },
  waiting_config: { label: "Chờ cấu hình", color: "text-amber-700" },
  error: { label: "Lỗi kết nối", color: "text-red-700" },
};

export function DiagnosticsView() {
  const [services, setServices] = useState<DiagnosticServiceItem[]>([]);
  const [isChecking, setIsChecking] = useState(false);
  const [isProbingAi, setIsProbingAi] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [healthState, setHealthState] = useState<
    "checking" | "ok" | "offline" | "config" | "cors" | "timeout" | "overload"
  >("checking");
  const [bannerError, setBannerError] = useState<{
    category: string;
    message: string;
    remediation: string;
  } | null>(null);

  const buildFrontendItem = useCallback((): DiagnosticServiceItem => {
    const now = new Date().toISOString();
    if (API_CONFIG_ERROR) {
      return {
        id: "frontend",
        name: "Frontend Vercel",
        status: "error",
        checkedAt: now,
        latencyMs: 0,
        errorCode: "MISSING_OR_INVALID_VITE_API_BASE_URL",
        message: API_CONFIG_ERROR,
        remediation:
          "Vào Vercel → Project Settings → Environment Variables → thêm VITE_API_BASE_URL (URL HTTPS Cloud Run) và Redeploy.",
      };
    }
    return {
      id: "frontend",
      name: "Frontend Vercel",
      status: "ok",
      checkedAt: now,
      latencyMs: 0,
      message:
        API_MODE === "cloud_run"
          ? `Đang trỏ HTTPS tới Backend Cloud Run (${API_BASE_URL}). Môi trường: ${API_CONFIG.envName}.`
          : `Đang chạy chế độ cùng máy chủ (${API_CONFIG.envName}). Khi deploy Vercel, hãy đặt VITE_API_BASE_URL.`,
    };
  }, []);

  const runDiagnostics = useCallback(
    async (probeAi: boolean) => {
      if (probeAi) setIsProbingAi(true);
      else setIsChecking(true);
      setBannerError(null);
      setHealthState("checking");

      const frontendItem = buildFrontendItem();

      if (API_CONFIG_ERROR) {
        setHealthState("config");
        setBannerError({
          category: "Sai cấu hình URL",
          message: API_CONFIG_ERROR,
          remediation:
            "Đặt VITE_API_BASE_URL=https://ten-backend.run.app trên Vercel và chạy Redeploy.",
        });
        const now = new Date().toISOString();
        setServices([
          frontendItem,
          {
            id: "backend",
            name: "Backend Cloud Run",
            status: "waiting_config",
            checkedAt: now,
            latencyMs: 0,
            errorCode: "WAITING_URL",
            message: "CHỜ CẤU HÌNH: Chưa có URL Cloud Run hợp lệ.",
          },
          {
            id: "gateway",
            name: "API Gateway",
            status: "waiting_config",
            checkedAt: now,
            latencyMs: 0,
            message: "Chưa kiểm tra do thiếu URL Backend.",
          },
          {
            id: "postgres",
            name: "PostgreSQL",
            status: "waiting_config",
            checkedAt: now,
            latencyMs: 0,
            message: "Chưa kiểm tra do thiếu URL Backend.",
          },
          {
            id: "storage",
            name: "Cloud Storage",
            status: "waiting_config",
            checkedAt: now,
            latencyMs: 0,
            message: "Chưa kiểm tra do thiếu URL Backend.",
          },
          {
            id: "gemini",
            name: "Gemini API",
            status: "waiting_config",
            checkedAt: now,
            latencyMs: 0,
            message: "Chưa kiểm tra do thiếu URL Backend.",
          },
          {
            id: "openai",
            name: "OpenAI API",
            status: "waiting_config",
            checkedAt: now,
            latencyMs: 0,
            message: "Chưa kiểm tra do thiếu URL Backend.",
          },
        ]);
        setLastCheckedAt(now);
        setIsChecking(false);
        setIsProbingAi(false);
        return;
      }

      const started = Date.now();
      try {
        await checkServer();
        const diag = await getDiagnostics(probeAi);
        const latency = Date.now() - started;
        setHealthState("ok");
        setLastCheckedAt(diag.checkedAt);
        const merged = [
          frontendItem,
          ...diag.services.map((s) =>
            s.id === "backend" && s.latencyMs === 0 ? { ...s, latencyMs: latency } : s
          ),
        ];
        setServices(merged);
      } catch (err) {
        const now = new Date().toISOString();
        const apiErr =
          err instanceof ApiError
            ? err
            : new ApiError(
                0,
                err instanceof Error ? err.message : "Không thể kết nối Backend."
              );

        if (apiErr.category === "CORS") setHealthState("cors");
        else if (apiErr.category === "TIMEOUT") setHealthState("timeout");
        else if (apiErr.category === "HTTP_429" || apiErr.category === "HTTP_503")
          setHealthState("overload");
        else if (apiErr.category === "CONFIG") setHealthState("config");
        else setHealthState("offline");

        setBannerError({
          category: apiErr.category,
          message: apiErr.message,
          remediation: apiErr.remediation,
        });
        setServices([
          frontendItem,
          {
            id: "backend",
            name: "Backend Cloud Run",
            status: "error",
            checkedAt: now,
            latencyMs: Date.now() - started,
            errorCode: apiErr.category,
            httpStatus: apiErr.status || undefined,
            message: apiErr.message,
            remediation: apiErr.remediation,
          },
        ]);
        setLastCheckedAt(now);
      } finally {
        setIsChecking(false);
        setIsProbingAi(false);
      }
    },
    [buildFrontendItem]
  );

  const handleTestSingleAi = async (provider: "gemini" | "openai") => {
    setIsProbingAi(true);
    try {
      const result = await testAIProvider(provider);
      setServices((prev) =>
        prev.map((item) =>
          item.id === provider
            ? {
                ...item,
                status: result.status === "connected" ? "ok" : result.status,
                checkedAt: result.checkedAt,
                latencyMs: result.latencyMs ?? 0,
                errorCode: result.errorCode,
                httpStatus: result.httpStatus,
                message: result.message,
                remediation: result.remediation,
              }
            : item
        )
      );
      setLastCheckedAt(result.checkedAt);
    } catch (err) {
      const apiErr =
        err instanceof ApiError
          ? err
          : new ApiError(0, err instanceof Error ? err.message : "Lỗi kiểm tra API.");
      setServices((prev) =>
        prev.map((item) =>
          item.id === provider
            ? {
                ...item,
                status: "error",
                checkedAt: new Date().toISOString(),
                errorCode: apiErr.category,
                httpStatus: apiErr.status || undefined,
                message: apiErr.message,
                remediation: apiErr.remediation,
              }
            : item
        )
      );
    } finally {
      setIsProbingAi(false);
    }
  };

  useEffect(() => {
    runDiagnostics(false);
  }, [runDiagnostics]);

  const healthLabelMap = {
    checking: "Đang kiểm tra...",
    ok: "Máy chủ hoạt động",
    offline: "Không kết nối được",
    config: "Sai cấu hình URL",
    cors: "Lỗi CORS",
    timeout: "Hết thời gian phản hồi",
    overload: "Máy chủ quá tải",
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F4C5C] mb-1">
            Quản trị
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            QUẢN TRỊ → CHẨN ĐOÁN KẾT NỐI
          </h1>
          <p className="text-sm text-slate-600 mt-2 max-w-3xl">
            Kiểm tra thực tế trạng thái kết nối giữa Vercel Frontend, Google Cloud Run
            Backend, API Gateway, cơ sở dữ liệu, Cloud Storage, Gemini API và OpenAI API.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isChecking || isProbingAi}
            onClick={() => runDiagnostics(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-60"
          >
            {isChecking ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Kiểm tra hạ tầng
          </button>

          <button
            type="button"
            disabled={isChecking || isProbingAi}
            onClick={() => runDiagnostics(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg cursor-pointer disabled:opacity-60"
          >
            {isProbingAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Activity className="w-3.5 h-3.5" />
            )}
            Kiểm tra toàn bộ (gồm Gemini & OpenAI)
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">
            Trạng thái máy chủ Backend
          </div>
          <div className="text-lg font-bold text-slate-900">
            {healthLabelMap[healthState]}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {lastCheckedAt
              ? `Lần kiểm tra cuối: ${new Date(lastCheckedAt).toLocaleString("vi-VN")}`
              : "Chưa có dữ liệu kiểm tra"}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">
            Địa chỉ API đang dùng
          </div>
          <div className="text-sm font-mono font-semibold text-slate-900 break-all">
            {API_URL || "Chưa cấu hình"}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Chế độ:{" "}
            {API_MODE === "cloud_run"
              ? "Tách riêng (Vercel → Cloud Run)"
              : API_MODE === "same_origin"
                ? "Cùng máy chủ (Dev / Preview)"
                : "Thiếu biến môi trường"}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">
            Môi trường phát hiện
          </div>
          <div className="text-lg font-bold uppercase text-slate-900">
            {API_CONFIG.envName}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Không tự động chuyển sang dữ liệu giả lập khi lỗi
          </div>
        </div>
      </div>

      {bannerError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900 space-y-1">
          <div className="font-bold">
            Lỗi kết nối ({bannerError.category}): {bannerError.message}
          </div>
          <div className="text-xs text-red-800">
            Hướng khắc phục: {bannerError.remediation}
          </div>
        </div>
      )}

      {/* 7-Service Diagnostic Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Server className="w-4 h-4 text-[#0F4C5C]" />
            Chi tiết chẩn đoán 7 thành phần hệ thống
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isProbingAi || Boolean(API_CONFIG_ERROR)}
              onClick={() => handleTestSingleAi("gemini")}
              className="px-2.5 py-1.5 text-xs font-semibold text-[#0F4C5C] border border-[#0F4C5C]/30 rounded-lg hover:bg-[#0F4C5C]/5 cursor-pointer disabled:opacity-50"
            >
              Thử Gemini
            </button>
            <button
              type="button"
              disabled={isProbingAi || Boolean(API_CONFIG_ERROR)}
              onClick={() => handleTestSingleAi("openai")}
              className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              Thử OpenAI
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Dịch vụ</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Mã lỗi / HTTP</th>
                <th className="px-4 py-3 text-right">Độ trễ</th>
                <th className="px-4 py-3">Thời điểm</th>
                <th className="px-4 py-3">Chi tiết & Hướng dẫn khắc phục</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {services.map((s) => {
                const st = STATUS_STYLE[s.status];
                return (
                  <tr key={s.id} className="align-top">
                    <td className="px-4 py-3.5 font-semibold text-slate-900 whitespace-nowrap">
                      {s.name}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1.5 font-semibold ${st.color}`}>
                        {s.status === "ok" ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : s.status === "waiting_config" ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        {st.label}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-600 whitespace-nowrap">
                      {s.httpStatus ? `HTTP ${s.httpStatus}` : s.errorCode || "—"}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {s.latencyMs > 0 ? `${s.latencyMs} ms` : "—"}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-slate-500 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(s.checkedAt).toLocaleTimeString("vi-VN")}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 space-y-1 min-w-[260px]">
                      <div className="text-slate-800">{s.message}</div>
                      {s.remediation && (
                        <div className="text-slate-500">
                          <strong className="text-slate-700">Khắc phục:</strong>{" "}
                          {s.remediation}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explicit separation notice */}
      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
        Lưu ý: Hệ thống không đánh dấu Gemini API hoặc OpenAI API đã sẵn sàng chỉ dựa vào
        kết quả <code>/api/v1/system/health</code> của Backend. Hãy nhấn{" "}
        <strong>Kiểm tra toàn bộ (gồm Gemini & OpenAI)</strong> để gọi xác thực thực tế.
      </div>
    </div>
  );
}
