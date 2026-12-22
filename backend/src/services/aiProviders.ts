import { GoogleGenAI } from "@google/genai";
import {
  getGeminiApiKey,
  getOpenAIApiKey,
  getSecretNameHint,
  redactSecrets,
} from "./secretManager.ts";

export type AIProviderId = "gemini" | "openai";

export interface ProviderStatus {
  provider: AIProviderId;
  label: string;
  configured: boolean;
  connected: boolean;
  status: "connected" | "waiting_config" | "error";
  model: string;
  secretNameHint: string;
  latencyMs?: number;
  httpStatus?: number;
  errorCode?: string;
  message: string;
  remediation?: string;
  checkedAt: string;
}

const GEMINI_MODEL = (process.env.GEMINI_MODEL || "gemini-helium").trim();
const OPENAI_MODEL = (process.env.OPENAI_MODEL || "gpt-4o-mini").trim();

function extractHttpStatus(raw: string): number | undefined {
  const m = raw.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return m ? Number(m[1]) : undefined;
}

function getRemediationForStatus(status: number | undefined, provider: AIProviderId): string {
  if (status === 401 || status === 403) {
    return provider === "gemini"
      ? "Kiểm tra lại GEMINI_API_KEY trong Google Cloud Secret Manager và quyền truy cập API."
      : "Kiểm tra lại OPENAI_API_KEY trong Google Cloud Secret Manager và hạn mức dự án OpenAI.";
  }
  if (status === 429) {
    return provider === "gemini"
      ? "Gemini API đang chạm giới hạn lượt gọi (429). Chờ hồi hạn mức hoặc nâng cấp gói API."
      : "OpenAI API đang chạm giới hạn lượt gọi hoặc hết số dư (429). Kiểm tra billing trên OpenAI.";
  }
  if (status === 404) {
    return `Kiểm tra tên mô hình (${provider === "gemini" ? GEMINI_MODEL : OPENAI_MODEL}) còn được hỗ trợ không.`;
  }
  if (status && status >= 500) {
    return "Dịch vụ nhà cung cấp AI đang tạm gián đoạn. Thử kiểm tra lại sau ít phút.";
  }
  return "Kiểm tra kết nối Internet từ Cloud Run tới máy chủ AI và cấu hình API Key.";
}

export function getAIProvidersSummary(): ProviderStatus[] {
  const now = new Date().toISOString();
  const geminiKey = getGeminiApiKey();
  const openaiKey = getOpenAIApiKey();

  return [
    {
      provider: "gemini",
      label: "Google Gemini API",
      configured: Boolean(geminiKey),
      connected: false,
      status: "waiting_config",
      model: GEMINI_MODEL,
      secretNameHint: getSecretNameHint("gemini"),
      message: geminiKey
        ? "Đã phát hiện GEMINI_API_KEY trên máy chủ. Nhấn kiểm tra thực tế để xác nhận phản hồi."
        : "CHỜ CẤU HÌNH: Chưa đặt GEMINI_API_KEY trên máy chủ Cloud Run.",
      remediation: geminiKey
        ? "Nhấn Thử Gemini hoặc Kiểm tra toàn bộ để gọi xác thực thực tế."
        : `Gắn secret "${getSecretNameHint("gemini")}" vào biến môi trường GEMINI_API_KEY trên Cloud Run.`,
      checkedAt: now,
    },
    {
      provider: "openai",
      label: "OpenAI API",
      configured: Boolean(openaiKey),
      connected: false,
      status: "waiting_config",
      model: OPENAI_MODEL,
      secretNameHint: getSecretNameHint("openai"),
      message: openaiKey
        ? "Đã phát hiện OPENAI_API_KEY trên máy chủ. Nhấn kiểm tra thực tế để xác nhận phản hồi."
        : "CHỜ CẤU HÌNH: Chưa đặt OPENAI_API_KEY trên máy chủ Cloud Run.",
      remediation: openaiKey
        ? "Nhấn Thử OpenAI hoặc Kiểm tra toàn bộ để gọi xác thực thực tế."
        : `Gắn secret "${getSecretNameHint("openai")}" vào biến môi trường OPENAI_API_KEY trên Cloud Run.`,
      checkedAt: now,
    },
  ];
}

export async function testGeminiLive(): Promise<ProviderStatus> {
  const now = new Date().toISOString();
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return {
      provider: "gemini",
      label: "Google Gemini API",
      configured: false,
      connected: false,
      status: "waiting_config",
      model: GEMINI_MODEL,
      secretNameHint: getSecretNameHint("gemini"),
      errorCode: "MISSING_GEMINI_KEY",
      message: "CHỜ CẤU HÌNH: Chưa có GEMINI_API_KEY trên máy chủ.",
      remediation: `Gắn secret "${getSecretNameHint("gemini")}" vào biến môi trường GEMINI_API_KEY.`,
      checkedAt: now,
    };
  }

  const started = Date.now();
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    const resp = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: "Trả lời ngắn gọn đúng một từ: OK",
      store: false,
    });
    const latencyMs = Date.now() - started;
    const text = (resp.output_text || "").trim();
    if (!text) {
      return {
        provider: "gemini",
        label: "Google Gemini API",
        configured: true,
        connected: false,
        status: "error",
        model: GEMINI_MODEL,
        secretNameHint: getSecretNameHint("gemini"),
        latencyMs,
        errorCode: "EMPTY_RESPONSE",
        message: "Gemini phản hồi rỗng, chưa xác nhận sẵn sàng.",
        remediation: "Kiểm tra lại hạn mức và tên mô hình GEMINI_MODEL.",
        checkedAt: new Date().toISOString(),
      };
    }

    return {
      provider: "gemini",
      label: "Google Gemini API",
      configured: true,
      connected: true,
      status: "connected",
      model: GEMINI_MODEL,
      secretNameHint: getSecretNameHint("gemini"),
      latencyMs,
      httpStatus: 200,
      message: `Kết nối Gemini API thành công (${latencyMs} ms).`,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const clean = redactSecrets(err instanceof Error ? err.message : String(err));
    const httpStatus = extractHttpStatus(clean);
    return {
      provider: "gemini",
      label: "Google Gemini API",
      configured: true,
      connected: false,
      status: "error",
      model: GEMINI_MODEL,
      secretNameHint: getSecretNameHint("gemini"),
      latencyMs,
      httpStatus,
      errorCode: httpStatus ? `HTTP_${httpStatus}` : "GEMINI_ERROR",
      message: clean.slice(0, 260),
      remediation: getRemediationForStatus(httpStatus, "gemini"),
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function testOpenAILive(): Promise<ProviderStatus> {
  const now = new Date().toISOString();
  const apiKey = getOpenAIApiKey();
  if (!apiKey) {
    return {
      provider: "openai",
      label: "OpenAI API",
      configured: false,
      connected: false,
      status: "waiting_config",
      model: OPENAI_MODEL,
      secretNameHint: getSecretNameHint("openai"),
      errorCode: "MISSING_OPENAI_KEY",
      message: "CHỜ CẤU HÌNH: Chưa có OPENAI_API_KEY trên máy chủ.",
      remediation: `Gắn secret "${getSecretNameHint("openai")}" vào biến môi trường OPENAI_API_KEY.`,
      checkedAt: now,
    };
  }

  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        messages: [{ role: "user", content: "Reply with one word: OK" }],
        max_tokens: 5,
      }),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - started;
    if (!response.ok) {
      const rawBody = await response.text().catch(() => "");
      const clean = redactSecrets(rawBody || response.statusText).slice(0, 240);
      return {
        provider: "openai",
        label: "OpenAI API",
        configured: true,
        connected: false,
        status: "error",
        model: OPENAI_MODEL,
        secretNameHint: getSecretNameHint("openai"),
        latencyMs,
        httpStatus: response.status,
        errorCode: `HTTP_${response.status}`,
        message: `OpenAI trả về lỗi ${response.status}: ${clean}`,
        remediation: getRemediationForStatus(response.status, "openai"),
        checkedAt: new Date().toISOString(),
      };
    }

    return {
      provider: "openai",
      label: "OpenAI API",
      configured: true,
      connected: true,
      status: "connected",
      model: OPENAI_MODEL,
      secretNameHint: getSecretNameHint("openai"),
      latencyMs,
      httpStatus: 200,
      message: `Kết nối OpenAI API thành công (${latencyMs} ms).`,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const clean = redactSecrets(err instanceof Error ? err.message : String(err));
    return {
      provider: "openai",
      label: "OpenAI API",
      configured: true,
      connected: false,
      status: "error",
      model: OPENAI_MODEL,
      secretNameHint: getSecretNameHint("openai"),
      latencyMs,
      errorCode: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
      message: isTimeout
        ? "OpenAI API phản hồi quá thời gian cho phép (25s)."
        : clean.slice(0, 240),
      remediation: getRemediationForStatus(undefined, "openai"),
      checkedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function testAIProviderLive(provider: AIProviderId): Promise<ProviderStatus> {
  if (provider === "openai") return testOpenAILive();
  return testGeminiLive();
}
