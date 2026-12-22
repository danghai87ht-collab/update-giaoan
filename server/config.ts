import { GoogleGenAI } from "@google/genai";

export const GEMINI_MODEL_NAME = "gemini-helium";

const PLACEHOLDER_PATTERNS = [
  /^MY_GEMINI_API_KEY$/i,
  /^YOUR_.*API_KEY$/i,
  /^REPLACE_ME$/i,
  /^DIEN_.*KEY$/i,
  /^<.*>$/,
];

export interface ResolvedGeminiKey {
  apiKey: string | null;
  source: "GEMINI_API_KEY" | "GOOGLE_API_KEY" | null;
  isPlaceholder: boolean;
}

export interface GeminiConfigStatus {
  configured: boolean;
  envVarName: "GEMINI_API_KEY" | "GOOGLE_API_KEY";
  model: string;
  runtime: "vercel" | "node";
  isPlaceholder: boolean;
  message: string;
}

/**
 * Dynamically reads the Gemini API key from server environment variables on every call.
 * Never caches the key at module scope and never exposes the raw key to clients.
 */
export function resolveGeminiApiKey(): ResolvedGeminiKey {
  const candidates: Array<{
    name: "GEMINI_API_KEY" | "GOOGLE_API_KEY";
    value: string;
  }> = [
    { name: "GEMINI_API_KEY", value: (process.env.GEMINI_API_KEY ?? "").trim() },
    { name: "GOOGLE_API_KEY", value: (process.env.GOOGLE_API_KEY ?? "").trim() },
  ];

  for (const candidate of candidates) {
    if (!candidate.value) continue;
    const isPlaceholder = PLACEHOLDER_PATTERNS.some((re) =>
      re.test(candidate.value)
    );
    if (isPlaceholder) {
      return { apiKey: null, source: candidate.name, isPlaceholder: true };
    }
    return { apiKey: candidate.value, source: candidate.name, isPlaceholder: false };
  }

  return { apiKey: null, source: null, isPlaceholder: false };
}

/**
 * Returns safe metadata only — NEVER returns the raw key or partial key characters.
 */
export function getGeminiConfigStatus(): GeminiConfigStatus {
  const resolved = resolveGeminiApiKey();
  const runtime: "vercel" | "node" =
    process.env.VERCEL === "1" ? "vercel" : "node";

  if (resolved.apiKey && resolved.source) {
    return {
      configured: true,
      envVarName: resolved.source,
      model: GEMINI_MODEL_NAME,
      runtime,
      isPlaceholder: false,
      message: "Máy chủ đã sẵn sàng khóa Gemini API.",
    };
  }

  if (resolved.isPlaceholder) {
    return {
      configured: false,
      envVarName: resolved.source ?? "GEMINI_API_KEY",
      model: GEMINI_MODEL_NAME,
      runtime,
      isPlaceholder: true,
      message:
        runtime === "vercel"
          ? "Biến môi trường GEMINI_API_KEY trên Vercel đang là giá trị mẫu. Hãy thay bằng khóa thật rồi Redeploy."
          : "Biến môi trường GEMINI_API_KEY đang là giá trị mẫu. Hãy cập nhật khóa thật trong Secrets hoặc .env.",
    };
  }

  return {
    configured: false,
    envVarName: "GEMINI_API_KEY",
    model: GEMINI_MODEL_NAME,
    runtime,
    isPlaceholder: false,
    message:
      runtime === "vercel"
        ? "Chưa cấu hình biến môi trường GEMINI_API_KEY trên Vercel. Vui lòng thêm khóa trong Project Settings → Environment Variables rồi Redeploy."
        : "Chưa cấu hình biến môi trường GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập khóa Gemini trong Secrets hoặc tệp .env.",
  };
}

/**
 * Validates presence of a server-side Gemini API key and constructs a fresh SDK client per call.
 */
export function createGeminiClient(): GoogleGenAI {
  const resolved = resolveGeminiApiKey();
  if (!resolved.apiKey) {
    const status = getGeminiConfigStatus();
    throw new Error(status.message);
  }
  return new GoogleGenAI({
    apiKey: resolved.apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

/**
 * Redacts any configured API key value from error messages before returning to clients or logs.
 */
export function redactSecret(text: string): string {
  let sanitized = text;
  for (const raw of [process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY]) {
    const key = (raw ?? "").trim();
    if (key.length >= 8) {
      sanitized = sanitized.split(key).join("[GEMINI_API_KEY]");
    }
  }
  return sanitized;
}
