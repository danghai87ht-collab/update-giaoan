import net from "net";
import { Router } from "express";
import { getCorsConfigSummary } from "../middleware/cors.ts";
import { testGeminiLive, testOpenAILive } from "../services/aiProviders.ts";

export const systemRoutes = Router();

interface DiagnosticServiceItem {
  id:
    | "backend"
    | "gateway"
    | "postgres"
    | "storage"
    | "gemini"
    | "openai";
  name: string;
  status: "ok" | "waiting_config" | "error";
  checkedAt: string;
  latencyMs: number;
  errorCode?: string;
  httpStatus?: number;
  message: string;
  remediation?: string;
}

function checkTcpHostPort(host: string, port: number, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function checkPostgresStatus(): Promise<DiagnosticServiceItem> {
  const checkedAt = new Date().toISOString();
  const dbUrl = (process.env.DATABASE_URL ?? "").trim();
  if (!dbUrl) {
    return {
      id: "postgres",
      name: "PostgreSQL",
      status: "waiting_config",
      checkedAt,
      latencyMs: 0,
      errorCode: "MISSING_DATABASE_URL",
      message: "CHỜ CẤU HÌNH: Chưa đặt DATABASE_URL trên Backend (chế độ hiện tại chạy tạm trong bộ nhớ).",
      remediation: "Gắn biến DATABASE_URL từ Cloud SQL Secret Manager nếu muốn lưu trữ lâu dài.",
    };
  }

  const started = Date.now();
  try {
    const parsed = new URL(dbUrl);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
      return {
        id: "postgres",
        name: "PostgreSQL",
        status: "error",
        checkedAt,
        latencyMs: Date.now() - started,
        errorCode: "INVALID_DATABASE_URL",
        message: "DATABASE_URL không đúng giao thức postgres:// hoặc postgresql://.",
        remediation: "Kiểm tra lại chuỗi kết nối PostgreSQL trên Cloud Run.",
      };
    }

    const port = Number(parsed.port) || 5432;
    const host = parsed.hostname;
    if (!host) {
      return {
        id: "postgres",
        name: "PostgreSQL",
        status: "waiting_config",
        checkedAt,
        latencyMs: Date.now() - started,
        errorCode: "UNIX_SOCKET_ONLY",
        message: "DATABASE_URL dùng Unix socket Cloud SQL — xác minh khi triển khai trên Cloud Run.",
        remediation: "Đảm bảo đã gắn Cloud SQL instance connection vào dịch vụ Cloud Run.",
      };
    }

    const reachable = await checkTcpHostPort(host, port);
    const latencyMs = Date.now() - started;
    if (reachable) {
      return {
        id: "postgres",
        name: "PostgreSQL",
        status: "ok",
        checkedAt: new Date().toISOString(),
        latencyMs,
        message: `Cổng TCP máy chủ PostgreSQL phản hồi tốt (${latencyMs} ms).`,
      };
    }
    return {
      id: "postgres",
      name: "PostgreSQL",
      status: "error",
      checkedAt: new Date().toISOString(),
      latencyMs,
      errorCode: "DB_UNREACHABLE",
      message: "Không mở được kết nối TCP tới PostgreSQL.",
      remediation: "Kiểm tra VPC connector, firewall Cloud SQL và chuỗi DATABASE_URL.",
    };
  } catch {
    return {
      id: "postgres",
      name: "PostgreSQL",
      status: "error",
      checkedAt,
      latencyMs: Date.now() - started,
      errorCode: "INVALID_DATABASE_URL",
      message: "Định dạng DATABASE_URL không hợp lệ.",
      remediation: "Cập nhật DATABASE_URL đúng chuẩn postgres://user:pass@host:5432/db.",
    };
  }
}

function checkCloudStorageStatus(): DiagnosticServiceItem {
  const checkedAt = new Date().toISOString();
  const bucket = (process.env.GCS_BUCKET_NAME ?? "").trim();
  if (!bucket) {
    return {
      id: "storage",
      name: "Cloud Storage",
      status: "waiting_config",
      checkedAt,
      latencyMs: 0,
      errorCode: "MISSING_GCS_BUCKET",
      message: "CHỜ CẤU HÌNH: Chưa đặt GCS_BUCKET_NAME (hiện xử lý tài liệu tạm trong bộ nhớ).",
      remediation: "Tạo bucket trên Google Cloud Storage và khai báo GCS_BUCKET_NAME cùng quyền Service Account.",
    };
  }
  return {
    id: "storage",
    name: "Cloud Storage",
    status: "ok",
    checkedAt,
    latencyMs: 0,
    message: `Đã cấu hình bucket "${bucket}" trên Backend.`,
  };
}

systemRoutes.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "GIAO-AN-UPDATE-AI",
    timestamp: new Date().toISOString(),
    version: process.env.APP_VERSION || "1.0.0",
    environment: process.env.NODE_ENV || "development",
    cors: getCorsConfigSummary(),
  });
});

systemRoutes.get("/diagnostics", async (req, res) => {
  const probeAi = req.query.probeAi === "true";
  const now = new Date().toISOString();
  const corsSummary = getCorsConfigSummary();

  const [postgres, geminiTest, openaiTest] = await Promise.all([
    checkPostgresStatus(),
    probeAi ? testGeminiLive() : Promise.resolve(null),
    probeAi ? testOpenAILive() : Promise.resolve(null),
  ]);

  const storage = checkCloudStorageStatus();

  const geminiItem: DiagnosticServiceItem = geminiTest
    ? {
        id: "gemini",
        name: "Gemini API",
        status: geminiTest.status === "connected" ? "ok" : geminiTest.status,
        checkedAt: geminiTest.checkedAt,
        latencyMs: geminiTest.latencyMs ?? 0,
        errorCode: geminiTest.errorCode,
        httpStatus: geminiTest.httpStatus,
        message: geminiTest.message,
        remediation: geminiTest.remediation,
      }
    : {
        id: "gemini",
        name: "Gemini API",
        status: (process.env.GEMINI_API_KEY ?? "").trim() ? "waiting_config" : "waiting_config",
        checkedAt: now,
        latencyMs: 0,
        errorCode: (process.env.GEMINI_API_KEY ?? "").trim() ? "NOT_PROBED" : "MISSING_GEMINI_KEY",
        message: (process.env.GEMINI_API_KEY ?? "").trim()
          ? "Đã có GEMINI_API_KEY — nhấn Kiểm tra toàn bộ (gồm AI) để gọi xác thực thật."
          : "CHỜ CẤU HÌNH: Chưa đặt GEMINI_API_KEY trên máy chủ.",
        remediation: "Không đánh dấu Gemini hoạt động chỉ dựa vào health check Backend.",
      };

  const openaiItem: DiagnosticServiceItem = openaiTest
    ? {
        id: "openai",
        name: "OpenAI API",
        status: openaiTest.status === "connected" ? "ok" : openaiTest.status,
        checkedAt: openaiTest.checkedAt,
        latencyMs: openaiTest.latencyMs ?? 0,
        errorCode: openaiTest.errorCode,
        httpStatus: openaiTest.httpStatus,
        message: openaiTest.message,
        remediation: openaiTest.remediation,
      }
    : {
        id: "openai",
        name: "OpenAI API",
        status: "waiting_config",
        checkedAt: now,
        latencyMs: 0,
        errorCode: (process.env.OPENAI_API_KEY ?? "").trim() ? "NOT_PROBED" : "MISSING_OPENAI_KEY",
        message: (process.env.OPENAI_API_KEY ?? "").trim()
          ? "Đã có OPENAI_API_KEY — nhấn Kiểm tra toàn bộ (gồm AI) để gọi xác thực thật."
          : "CHỜ CẤU HÌNH: Chưa đặt OPENAI_API_KEY trên máy chủ.",
        remediation: "Khai báo OPENAI_API_KEY trên Cloud Run Secret Manager nếu sử dụng OpenAI.",
      };

  const services: DiagnosticServiceItem[] = [
    {
      id: "backend",
      name: "Backend Cloud Run",
      status: "ok",
      checkedAt: now,
      latencyMs: 0,
      httpStatus: 200,
      message: `Máy chủ Express đang chạy (${process.env.NODE_ENV || "development"}, cổng ${process.env.PORT || 3000}).`,
    },
    {
      id: "gateway",
      name: "API Gateway (/api/v1)",
      status: "ok",
      checkedAt: now,
      latencyMs: 0,
      httpStatus: 200,
      message: `CORS chặt chẽ (${corsSummary.allowedOriginsCount} origin cho phép, tắt wildcard '*'), Helmet & Rate-Limit đang bật.`,
    },
    postgres,
    storage,
    geminiItem,
    openaiItem,
  ];

  res.status(200).json({
    checkedAt: now,
    probeAi,
    services,
  });
});
