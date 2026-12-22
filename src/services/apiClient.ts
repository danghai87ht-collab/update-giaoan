import { API_CONFIG_ERROR, API_URL } from "../config/api.ts";

export type NetworkErrorCategory =
  | "CONFIG"
  | "DNS_OR_NETWORK"
  | "HTTPS"
  | "CORS"
  | "TIMEOUT"
  | "HTTP_401"
  | "HTTP_403"
  | "HTTP_404"
  | "HTTP_429"
  | "HTTP_500"
  | "HTTP_502"
  | "HTTP_503"
  | "HTTP_504"
  | "UNKNOWN";

export class ApiError extends Error {
  public status: number;
  public category: NetworkErrorCategory;
  public remediation: string;

  constructor(
    status: number,
    message: string,
    category?: NetworkErrorCategory,
    remediation?: string
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.category = category ?? classifyHttpStatus(status);
    this.remediation = remediation ?? remediationForCategory(this.category);
  }
}

export function classifyHttpStatus(status: number): NetworkErrorCategory {
  switch (status) {
    case 401:
      return "HTTP_401";
    case 403:
      return "HTTP_403";
    case 404:
      return "HTTP_404";
    case 429:
      return "HTTP_429";
    case 500:
      return "HTTP_500";
    case 502:
      return "HTTP_502";
    case 503:
      return "HTTP_503";
    case 504:
      return "HTTP_504";
    default:
      return status >= 500 ? "HTTP_500" : "UNKNOWN";
  }
}

export function remediationForCategory(category: NetworkErrorCategory): string {
  switch (category) {
    case "CONFIG":
      return "Kiểm tra biến môi trường VITE_API_BASE_URL trên Vercel (phải là URL HTTPS của Cloud Run) và Redeploy.";
    case "DNS_OR_NETWORK":
      return "Kiểm tra lại tên miền Cloud Run có tồn tại, dịch vụ Cloud Run đang bật và trình duyệt có kết nối Internet.";
    case "HTTPS":
      return "Đảm bảo Backend Cloud Run sử dụng chứng chỉ HTTPS hợp lệ và URL bắt đầu bằng https://.";
    case "CORS":
      return "Thêm đúng tên miền Vercel vào biến CORS_ORIGINS (hoặc VERCEL_PREVIEW_REGEX) trên Backend Cloud Run.";
    case "TIMEOUT":
      return "Máy chủ phản hồi quá thời gian cho phép. Thử lại hoặc kiểm tra log tải nặng / cold start trên Cloud Run.";
    case "HTTP_401":
      return "Yêu cầu chưa được xác thực (401). Kiểm tra cấu hình xác thực/khóa API.";
    case "HTTP_403":
      return "Bị từ chối quyền truy cập (403). Kiểm tra CORS_ORIGINS trên Backend hoặc quyền truy cập IAM Cloud Run.";
    case "HTTP_404":
      return "Không tìm thấy đường dẫn API (404). Kiểm tra VITE_API_BASE_URL và tiền tố /api/v1 trên Backend.";
    case "HTTP_429":
      return "Vượt quá giới hạn lượt gọi (429). Chờ ít phút trước khi thử lại.";
    case "HTTP_500":
      return "Lỗi nội bộ trên Backend (500). Xem log dịch vụ Cloud Run để kiểm tra chi tiết.";
    case "HTTP_502":
      return "Bad Gateway (502). Kiểm tra container Cloud Run có khởi động ổn định không.";
    case "HTTP_503":
      return "Máy chủ tạm quá tải hoặc đang khởi động lại (503). Thử lại sau vài giây.";
    case "HTTP_504":
      return "Gateway Timeout (504). Tăng thời gian timeout trên Cloud Run khi xử lý tệp lớn.";
    default:
      return "Kiểm tra trạng thái Backend Cloud Run và thử lại.";
  }
}

export function buildApiEndpointUrl(path: string): string {
  if (!API_URL || API_CONFIG_ERROR) {
    throw new ApiError(
      0,
      API_CONFIG_ERROR || "Chưa cấu hình địa chỉ máy chủ Backend.",
      "CONFIG"
    );
  }
  return `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

function classifyFetchFailure(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof DOMException && error.name === "AbortError") {
    return new ApiError(
      0,
      "Máy chủ phản hồi quá thời gian cho phép.",
      "TIMEOUT"
    );
  }

  const msg = error instanceof Error ? error.message : String(error);
  if (/ERR_CERT|SSL|TLS|HTTPS/i.test(msg)) {
    return new ApiError(0, "Lỗi kết nối HTTPS tới Backend.", "HTTPS");
  }
  if (/cors/i.test(msg)) {
    return new ApiError(
      0,
      "Lỗi CORS: Tên miền Frontend chưa được Backend cho phép truy cập.",
      "CORS"
    );
  }
  if (/ERR_NAME_NOT_RESOLVED|DNS/i.test(msg)) {
    return new ApiError(0, "Lỗi DNS: Không phân giải được địa chỉ máy chủ Backend.", "DNS_OR_NETWORK");
  }

  return new ApiError(
    0,
    "Không thể kết nối Backend. Hãy kiểm tra URL máy chủ, CORS và trạng thái Cloud Run.",
    "DNS_OR_NETWORK"
  );
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const url = buildApiEndpointUrl(path);
  const { timeoutMs = 120000, ...fetchInit } = options;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = new Headers(fetchInit.headers);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    if (fetchInit.body && !(fetchInit.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(url, {
      ...fetchInit,
      headers,
      signal: controller.signal,
      credentials: "omit",
    });

    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json().catch(() => null)
      : await response.text().catch(() => "");

    if (!response.ok) {
      const code =
        typeof data === "object" && data !== null && "code" in data
          ? String((data as { code?: unknown }).code ?? "")
          : "";
      const message =
        typeof data === "object" && data !== null
          ? String(
              (data as { message?: unknown; error?: unknown }).message ||
                (data as { error?: unknown }).error ||
                `Yêu cầu API thất bại (${response.status})`
            )
          : String(data || `Yêu cầu API thất bại (${response.status})`);

      const category: NetworkErrorCategory =
        code === "CORS_ORIGIN_DENIED" ? "CORS" : classifyHttpStatus(response.status);
      throw new ApiError(response.status, message, category);
    }

    return data as T;
  } catch (error) {
    throw classifyFetchFailure(error);
  } finally {
    clearTimeout(timeout);
  }
}

export async function apiStreamRequest(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const url = buildApiEndpointUrl(path);
  try {
    const headers = new Headers(options.headers);
    const response = await fetch(url, {
      ...options,
      headers,
      credentials: "omit",
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new ApiError(
        response.status,
        body?.message || body?.error || `Lỗi kết nối luồng phân tích (${response.status}).`
      );
    }
    return response;
  } catch (error) {
    throw classifyFetchFailure(error);
  }
}

export async function apiDownloadBlob(
  path: string
): Promise<{ blob: Blob; filename: string | null }> {
  const url = buildApiEndpointUrl(path);
  try {
    const response = await fetch(url, {
      credentials: "omit",
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new ApiError(
        response.status,
        errBody?.message || errBody?.error || `Không thể tải tệp (${response.status}).`
      );
    }
    const disposition = response.headers.get("Content-Disposition") || "";
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const asciiMatch = disposition.match(/filename="([^"]+)"/i);
    const filename = utf8Match
      ? decodeURIComponent(utf8Match[1])
      : asciiMatch
        ? asciiMatch[1]
        : null;
    const blob = await response.blob();
    return { blob, filename };
  } catch (error) {
    throw classifyFetchFailure(error);
  }
}
