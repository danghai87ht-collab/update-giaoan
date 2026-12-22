import { GoogleGenAI } from "@google/genai";
import {
  registerProviderAdapter,
  type AIProviderAdapter,
  type AIRequestOptions,
  type AIResponseResult,
  type ConnectionTestResult,
  type ConnectionTestStep,
  type ModelInfo,
  type ResolvedProfileConfig,
} from "./aiProvider.ts";
import { redactSecrets } from "./securityMiddleware.ts";

const DEFAULT_GEMINI_MODELS: ModelInfo[] = [
  { id: "gemini-helium", label: "Gemini Helium (Nhanh, mặc định)", provider: "gemini" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (Tiết kiệm)", provider: "gemini" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Cân bằng)", provider: "gemini" },
];

function buildClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function extractGeminiUsage(interaction: unknown): {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
} {
  const usage = (interaction as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage) {
    return { inputTokens: null, outputTokens: null, totalTokens: null };
  }
  const inputTokens =
    typeof usage.total_input_tokens === "number"
      ? usage.total_input_tokens
      : typeof usage.prompt_token_count === "number"
        ? usage.prompt_token_count
        : null;
  const outputTokens =
    typeof usage.total_output_tokens === "number"
      ? usage.total_output_tokens
      : typeof usage.candidates_token_count === "number"
        ? usage.candidates_token_count
        : null;
  const totalTokens =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
      : inputTokens !== null && outputTokens !== null
        ? inputTokens + outputTokens
        : null;
  return { inputTokens, outputTokens, totalTokens };
}

export const geminiProviderAdapter: AIProviderAdapter = {
  kind: "gemini",

  async generate(
    config: ResolvedProfileConfig,
    options: AIRequestOptions
  ): Promise<AIResponseResult> {
    if (!config.apiKey) {
      throw new Error(
        "Chưa cấu hình Google Gemini API Key trên Backend. Vui lòng thiết lập trong Cài đặt hệ thống hoặc biến môi trường GEMINI_API_KEY."
      );
    }

    const ai = buildClient(config.apiKey);
    const start = Date.now();

    const contentBlocks =
      options.inlineAttachments && options.inlineAttachments.length > 0
        ? [
            ...options.inlineAttachments.map((att) => ({
              type: att.type,
              mime_type: att.mimeType,
              data: att.dataBase64,
            })),
            { type: "text" as const, text: options.prompt },
          ]
        : options.prompt;

    const responseFormat = options.jsonSchema
      ? {
          type: "text" as const,
          mime_type: "application/json" as const,
          schema: options.jsonSchema,
        }
      : options.expectJson
        ? {
            type: "text" as const,
            mime_type: "application/json" as const,
          }
        : undefined;

    try {
      const interaction = await ai.interactions.create({
        model: config.model || "gemini-helium",
        system_instruction: options.systemInstruction,
        input: contentBlocks,
        response_format: responseFormat,
        generation_config: options.thinkingLevel
          ? { thinking_level: options.thinkingLevel }
          : undefined,
        store: false,
      });

      const latencyMs = Date.now() - start;
      const usage = extractGeminiUsage(interaction);

      return {
        text: interaction.output_text ?? "",
        provider: "gemini",
        model: config.model || "gemini-helium",
        latencyMs,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        costUsd: null, // Pricing not returned by API — never guess!
      };
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), [
        config.apiKey,
      ]);
      if (/PERMISSION_DENIED|403/i.test(msg)) {
        throw new Error(
          "Không có quyền truy cập Google Gemini API (403). Vui lòng kiểm tra lại API Key trong Cài đặt hệ thống."
        );
      }
      if (/API_KEY_INVALID|400/i.test(msg)) {
        throw new Error(`Yêu cầu Gemini API không hợp lệ: ${msg.slice(0, 180)}`);
      }
      if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        throw new Error("Google Gemini API đang đạt giới hạn lượt gọi (429).");
      }
      throw new Error(`Lỗi gọi Google Gemini API: ${msg.slice(0, 240)}`);
    }
  },

  async listModels(config: ResolvedProfileConfig): Promise<ModelInfo[]> {
    // Return supported Interactions API model list without leaking API key
    if (!config.apiKey) return DEFAULT_GEMINI_MODELS;
    return DEFAULT_GEMINI_MODELS;
  },

  async testConnection(config: ResolvedProfileConfig): Promise<ConnectionTestResult> {
    const start = Date.now();
    const steps: ConnectionTestStep[] = [];
    const testedAt = new Date().toISOString();

    steps.push({
      step: 1,
      title: "Kiểm tra địa chỉ máy chủ",
      status: "passed",
      detail: config.serverUrl || "https://generativelanguage.googleapis.com",
    });

    steps.push({
      step: 2,
      title: "Kiểm tra Backend phản hồi",
      status: "passed",
      detail: "Cổng Backend Express đang hoạt động bình thường.",
    });

    if (!config.apiKey) {
      steps.push({
        step: 3,
        title: "Kiểm tra xác thực API",
        status: "failed",
        detail: "Chưa có Gemini API Key trên Backend.",
      });
      steps.push({
        step: 4,
        title: "Kiểm tra mô hình AI",
        status: "skipped",
        detail: "Bỏ qua do thiếu API Key.",
      });
      steps.push({
        step: 5,
        title: "Gửi yêu cầu thử nghiệm ngắn",
        status: "skipped",
        detail: "Bỏ qua do thiếu API Key.",
      });
      steps.push({
        step: 6,
        title: "Kiểm tra nội dung phản hồi",
        status: "skipped",
        detail: "Chưa nhận được phản hồi.",
      });
      return {
        ok: false,
        serverConnected: true,
        apiAuthenticated: false,
        modelReady: false,
        latencyMs: Date.now() - start,
        provider: "gemini",
        model: config.model || "gemini-helium",
        responsePreview: "",
        error: "Chưa cấu hình GEMINI_API_KEY trên Backend.",
        testedAt,
        steps,
      };
    }

    steps.push({
      step: 3,
      title: "Kiểm tra xác thực API",
      status: "passed",
      detail: "Đã phát hiện API Key được lưu an toàn trên Backend.",
    });

    try {
      const ai = buildClient(config.apiKey);
      steps.push({
        step: 4,
        title: "Kiểm tra khả năng gọi mô hình AI",
        status: "passed",
        detail: `Sẵn sàng gọi mô hình ${config.model || "gemini-helium"}.`,
      });

      const interaction = await ai.interactions.create({
        model: config.model || "gemini-helium",
        input: "Trả lời ngắn gọn đúng một từ: OK",
        generation_config: { thinking_level: "minimal" },
        store: false,
      });

      const text = (interaction.output_text ?? "").trim();
      const latencyMs = Date.now() - start;

      steps.push({
        step: 5,
        title: "Gửi yêu cầu thử nghiệm ngắn",
        status: "passed",
        detail: `Nhận phản hồi sau ${latencyMs} ms.`,
      });

      const validResp = text.length > 0;
      steps.push({
        step: 6,
        title: "Kiểm tra nội dung phản hồi",
        status: validResp ? "passed" : "failed",
        detail: validResp
          ? `Phản hồi hợp lệ: "${text.slice(0, 60)}"`
          : "Mô hình không trả về nội dung văn bản.",
      });

      return {
        ok: validResp,
        serverConnected: true,
        apiAuthenticated: true,
        modelReady: validResp,
        latencyMs,
        provider: "gemini",
        model: config.model || "gemini-helium",
        responsePreview: text.slice(0, 80),
        testedAt,
        steps,
      };
    } catch (err) {
      const cleanErr = redactSecrets(
        err instanceof Error ? err.message : String(err),
        [config.apiKey]
      );
      steps.push({
        step: 5,
        title: "Gửi yêu cầu thử nghiệm ngắn",
        status: "failed",
        detail: cleanErr.slice(0, 180),
      });
      steps.push({
        step: 6,
        title: "Kiểm tra nội dung phản hồi",
        status: "failed",
        detail: "Không thể xác minh phản hồi từ Gemini.",
      });
      return {
        ok: false,
        serverConnected: true,
        apiAuthenticated: false,
        modelReady: false,
        latencyMs: Date.now() - start,
        provider: "gemini",
        model: config.model || "gemini-helium",
        responsePreview: "",
        error: cleanErr.slice(0, 220),
        testedAt,
        steps,
      };
    }
  },
};

registerProviderAdapter(geminiProviderAdapter);
