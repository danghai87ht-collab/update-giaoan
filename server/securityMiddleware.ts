import type { NextFunction, Request, Response } from "express";

const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.internal",
  "169.254.170.2",
]);

/**
 * Redact API keys and secrets from any log message, error string, or outbound diagnostic.
 */
export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  let output = input || "";
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      output = output.split(secret).join("[REDACTED]");
    }
  }
  // Scrub common API key patterns (OpenAI, Gemini/Google, Anthropic, Bearer tokens)
  output = output
    .replace(/sk-[a-zA-Z0-9_-]{12,}/g, "sk-****[REDACTED]")
    .replace(/AIza[a-zA-Z0-9_-]{16,}/g, "AIza****[REDACTED]")
    .replace(/Bearer\s+[a-zA-Z0-9._-]{16,}/gi, "Bearer [REDACTED]");
  return output;
}

/**
 * Return a safe masked representation of an API key (never exposes the full secret).
 */
export function maskApiKey(key?: string): string {
  const trimmed = (key ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "****";
  const prefix = trimmed.startsWith("sk-")
    ? "sk-"
    : trimmed.startsWith("AIza")
      ? "AIza"
      : trimmed.slice(0, 3);
  const suffix = trimmed.slice(-4);
  return `${prefix}****${suffix}`;
}

/**
 * Validate admin-supplied Server URL / API Endpoint against non-HTTP schemes and cloud metadata SSRF.
 */
export function validateProviderUrl(rawUrl: string): {
  ok: boolean;
  normalized?: string;
  error?: string;
} {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return { ok: false, error: "Địa chỉ máy chủ không được để trống." };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Địa chỉ máy chủ không hợp lệ (cần dạng https://... hoặc http://...).",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "Chỉ cho phép giao thức http:// hoặc https://.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Không được nhúng thông tin xác thực/API Key trực tiếp trong URL.",
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host)) {
    return {
      ok: false,
      error: "Địa chỉ máy chủ này bị chặn vì lý do an toàn hệ thống.",
    };
  }

  // Block bare IPv4 link-local 169.254.0.0/16
  if (/^169\.254\.\d+\.\d+$/.test(host)) {
    return {
      ok: false,
      error: "Địa chỉ link-local bị chặn vì lý do an toàn.",
    };
  }

  const allowLocal = process.env.ALLOW_LOCAL_AI_ENDPOINTS !== "false";
  const isLocalHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "ollama" ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);

  if (isLocalHost && !allowLocal) {
    return {
      ok: false,
      error:
        "Máy chủ đã tắt tùy chọn kết nối địa chỉ nội bộ (ALLOW_LOCAL_AI_ENDPOINTS=false).",
    };
  }

  // Remove trailing slash for clean concatenation
  const normalized = parsed.toString().replace(/\/+$/, "");
  return { ok: true, normalized };
}

/**
 * Security headers middleware for API & SPA responses.
 */
export function securityHeadersMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  // Enforce no-store on API responses containing config/analysis data
  if (_req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
}

/**
 * Simple sliding-window in-memory rate limiter keyed by IP + route group.
 */
const buckets = new Map<string, number[]>();

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  label: string;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip =
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      "unknown";
    const key = `${options.label}::${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = (buckets.get(key) ?? []).filter((t) => t > cutoff);

    if (prev.length >= options.maxRequests) {
      res.status(429).json({
        error: "Bạn đang gửi yêu cầu quá nhanh. Vui lòng thử lại sau ít giây.",
      });
      return;
    }

    prev.push(now);
    buckets.set(key, prev);
    next();
  };
}
