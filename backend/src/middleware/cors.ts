import cors from "cors";

export class CorsOriginError extends Error {
  public status = 403;
  public code = "CORS_ORIGIN_DENIED";

  constructor(origin: string) {
    super(`Origin "${origin}" không được phép truy cập Backend.`);
    this.name = "CorsOriginError";
  }
}

function getAllowedOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const frontendUrl = (process.env.FRONTEND_APP_URL || "").trim().replace(/\/+$/, "");
  if (frontendUrl) configured.push(frontendUrl);

  const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (appUrl) configured.push(appUrl);

  if (process.env.NODE_ENV !== "production") {
    configured.push("http://localhost:3000", "http://127.0.0.1:3000");
  }

  return Array.from(new Set(configured));
}

function buildPreviewRegex(): RegExp | null {
  const raw = (process.env.VERCEL_PREVIEW_REGEX || "").trim();
  if (!raw) return null;
  try {
    return new RegExp(raw);
  } catch {
    console.warn("VERCEL_PREVIEW_REGEX không hợp lệ và đã bị bỏ qua.");
    return null;
  }
}

export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, "");
  const allowed = getAllowedOrigins();
  if (allowed.includes(normalized)) return true;

  const previewRegex = buildPreviewRegex();
  if (previewRegex && previewRegex.test(normalized)) return true;

  return false;
}

export function getCorsConfigSummary() {
  return {
    allowedOriginsCount: getAllowedOrigins().length,
    hasVercelPreviewRegex: Boolean((process.env.VERCEL_PREVIEW_REGEX || "").trim()),
    wildcardDisabled: true,
    credentials: false,
  };
}

export const corsMiddleware = cors({
  origin(origin, callback) {
    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }
    return callback(new CorsOriginError(origin || ""));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Accept"],
  exposedHeaders: ["Content-Disposition", "X-Applied-Changes", "X-Preserved-Original"],
  credentials: false,
  maxAge: 86400,
});
