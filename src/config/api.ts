export type ApiRuntimeMode = "cloud_run" | "same_origin" | "misconfigured";

export interface ApiResolution {
  baseUrl: string;
  prefix: string;
  apiUrl: string;
  mode: ApiRuntimeMode;
  envName: "development" | "preview" | "production";
  configError: string | null;
  rawConfigured: boolean;
}

const rawApiUrl = (import.meta.env.VITE_API_BASE_URL ?? "").trim();

function detectEnvName(): "development" | "preview" | "production" {
  if (import.meta.env.DEV) return "development";
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("vercel.app") && host.includes("-git-")) return "preview";
    if (host.startsWith("ais-dev-") || host.startsWith("ais-pre-")) return "preview";
  }
  return "production";
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "0.0.0.0" || h === "::1";
}

export function normalizeApiUrl(value?: string): string {
  if (!value || !value.trim()) {
    throw new Error("Chưa cấu hình VITE_API_BASE_URL trên Vercel.");
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(
      "VITE_API_BASE_URL không đúng định dạng URL (ví dụ: https://ten-backend.run.app)."
    );
  }

  const isLocal = isLocalHostname(url.hostname);

  if (import.meta.env.PROD && isLocal) {
    throw new Error(
      "Không được sử dụng localhost làm địa chỉ Backend trong bản Production."
    );
  }

  if (url.protocol !== "https:" && !(import.meta.env.DEV && isLocal && url.protocol === "http:")) {
    throw new Error("Backend Production bắt buộc sử dụng HTTPS.");
  }

  return url.origin + url.pathname.replace(/\/+$/, "");
}

function resolveApiConfig(): ApiResolution {
  const prefix = "/api/v1";
  const envName = detectEnvName();

  // Always prefer explicit VITE_API_BASE_URL when supplied (Vercel Production / Preview / custom Cloud Run)
  if (rawApiUrl) {
    try {
      const normalized = normalizeApiUrl(rawApiUrl);
      return {
        baseUrl: normalized,
        prefix,
        apiUrl: `${normalized}${prefix}`,
        mode: "cloud_run",
        envName,
        configError: null,
        rawConfigured: true,
      };
    } catch (err) {
      return {
        baseUrl: "",
        prefix,
        apiUrl: "",
        mode: "misconfigured",
        envName,
        configError:
          err instanceof Error
            ? err.message
            : "Địa chỉ VITE_API_BASE_URL không hợp lệ.",
        rawConfigured: true,
      };
    }
  }

  // Missing VITE_API_BASE_URL:
  // On standalone Vercel deployment, MUST surface clear configuration error — never guess or use localhost.
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    const isVercel = host.endsWith(".vercel.app");

    if (isVercel) {
      return {
        baseUrl: "",
        prefix,
        apiUrl: "",
        mode: "misconfigured",
        envName,
        configError:
          "Chưa cấu hình VITE_API_BASE_URL trên Vercel. Hãy thêm URL HTTPS của Backend Google Cloud Run trong Project Settings → Environment Variables và Redeploy.",
        rawConfigured: false,
      };
    }

    // Embedded same-origin runtime (single-host Express + Vite dev/preview)
    const origin = window.location.origin.replace(/\/+$/, "");
    return {
      baseUrl: origin,
      prefix,
      apiUrl: `${origin}${prefix}`,
      mode: "same_origin",
      envName,
      configError: null,
      rawConfigured: false,
    };
  }

  return {
    baseUrl: "",
    prefix,
    apiUrl: "",
    mode: "misconfigured",
    envName,
    configError: "Chưa cấu hình VITE_API_BASE_URL.",
    rawConfigured: false,
  };
}

export const API_CONFIG = resolveApiConfig();
export const API_BASE_URL = API_CONFIG.baseUrl;
export const API_PREFIX = API_CONFIG.prefix;
export const API_URL = API_CONFIG.apiUrl;
export const API_MODE = API_CONFIG.mode;
export const API_CONFIG_ERROR = API_CONFIG.configError;
