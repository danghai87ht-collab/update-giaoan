import {
  registerProviderAdapter,
  type AIProviderAdapter,
  type AIRequestOptions,
  type AIResponseResult,
  type ConnectionTestResult,
  type ConnectionTestStep,
  type ModelInfo,
  type ProviderKind,
  type ResolvedProfileConfig,
} from "./aiProvider.ts";
import { redactSecrets, validateProviderUrl } from "./securityMiddleware.ts";

function buildFullEndpoint(config: ResolvedProfileConfig, defaultPath: string): string {
  const base = (config.serverUrl || "").replace(/\/+$/, "");
  const ep = (config.apiEndpoint || defaultPath).trim();
  if (!base) throw new Error("Chưa cấu hình địa chỉ máy chủ (Server URL).");
  if (/^https?:\/\//i.test(ep)) return ep;
  const normalizedPath = ep.startsWith("/") ? ep : `/${ep}`;
  return `${base}${normalizedPath}`;
}

function buildModelsUrl(config: ResolvedProfileConfig): string {
  const base = (config.serverUrl || "").replace(/\/+$/, "");
  if (config.provider === "ollama") return `${base}/api/tags`;
  return `${base}/v1/models`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(5000, timeoutMs));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function createOpenAICompatibleAdapter(kind: ProviderKind): AIProviderAdapter {
  const isOllama = kind === "ollama";

  return {
    kind,

    async generate(
      config: ResolvedProfileConfig,
      options: AIRequestOptions
    ): Promise<AIResponseResult> {
      const urlCheck = validateProviderUrl(config.serverUrl);
      if (!urlCheck.ok) {
        throw new Error(urlCheck.error || "URL máy chủ AI không hợp lệ.");
      }
      if (kind === "openai" && !config.apiKey) {
        throw new Error(
          "Chưa cấu hình OpenAI API Key trên Backend. Vui lòng thiết lập trong Cài đặt hệ thống."
        );
      }

      const defaultPath = isOllama ? "/api/chat" : "/v1/chat/completions";
      const targetUrl = buildFullEndpoint(config, defaultPath);
      const start = Date.now();

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (config.apiKey) {
        headers["Authorization"] = `Bearer ${config.apiKey}`;
      }

      const messages: Array<Record<string, unknown>> = [];
      if (options.systemInstruction) {
        messages.push({ role: "system", content: options.systemInstruction });
      }

      if (options.inlineAttachments && options.inlineAttachments.length > 0 && !isOllama) {
        const contentParts: Array<Record<string, unknown>> = [
          { type: "text", text: options.prompt },
        ];
        for (const att of options.inlineAttachments) {
          if (att.type === "image") {
            contentParts.push({
              type: "image_url",
              image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
            });
          }
        }
        messages.push({ role: "user", content: contentParts });
      } else {
        messages.push({ role: "user", content: options.prompt });
      }

      const bodyPayload: Record<string, unknown> = isOllama
        ? {
            model: config.model,
            messages,
            stream: false,
            ...(options.expectJson || options.jsonSchema ? { format: "json" } : {}),
          }
        : {
            model: config.model,
            messages,
            ...(options.expectJson || options.jsonSchema
              ? { response_format: { type: "json_object" } }
              : {}),
          };

      try {
        const res = await fetchWithTimeout(
          targetUrl,
          {
            method: "POST",
            headers,
            body: JSON.stringify(bodyPayload),
          },
          options.timeoutMs ?? config.timeoutMs
        );

        const latencyMs = Date.now() - start;
        const rawText = await res.text();
        if (!res.ok) {
          const clean = redactSecrets(rawText.slice(0, 260), [config.apiKey]);
          throw new Error(`Máy chủ AI phản hồi mã lỗi HTTP ${res.status}: ${clean}`);
        }

        const data = JSON.parse(rawText) as Record<string, unknown>;
        let text = "";
        let inputTokens: number | null = null;
        let outputTokens: number | null = null;
        let totalTokens: number | null = null;

        if (isOllama) {
          const message = data.message as { content?: string } | undefined;
          text = message?.content ?? (typeof data.response === "string" ? data.response : "");
          if (typeof data.prompt_eval_count === "number") inputTokens = data.prompt_eval_count;
          if (typeof data.eval_count === "number") outputTokens = data.eval_count;
          if (inputTokens !== null && outputTokens !== null) {
            totalTokens = inputTokens + outputTokens;
          }
        } else {
          const choices = data.choices as
            | Array<{ message?: { content?: string } }>
            | undefined;
          text = choices?.[0]?.message?.content ?? "";
          const usage = data.usage as Record<string, unknown> | undefined;
          if (usage) {
            if (typeof usage.prompt_tokens === "number") inputTokens = usage.prompt_tokens;
            if (typeof usage.completion_tokens === "number")
              outputTokens = usage.completion_tokens;
            if (typeof usage.total_tokens === "number") totalTokens = usage.total_tokens;
          }
        }

        return {
          text,
          provider: kind,
          model: config.model,
          latencyMs,
          inputTokens,
          outputTokens,
          totalTokens,
          costUsd: null, // Never fabricate pricing
        };
      } catch (err) {
        const msg =
          err instanceof Error && err.name === "AbortError"
            ? `Hết thời gian chờ phản hồi (${Math.round(
                (options.timeoutMs ?? config.timeoutMs) / 1000
              )} giây).`
            : redactSecrets(err instanceof Error ? err.message : String(err), [
                config.apiKey,
              ]);
        throw new Error(msg);
      }
    },

    async listModels(config: ResolvedProfileConfig): Promise<ModelInfo[]> {
      const urlCheck = validateProviderUrl(config.serverUrl);
      if (!urlCheck.ok) return [];
      const headers: Record<string, string> = {};
      if (config.apiKey) headers["Authorization"] = `Bearer ${config.apiKey}`;
      try {
        const res = await fetchWithTimeout(buildModelsUrl(config), { headers }, 10000);
        if (!res.ok) return [];
        const data = (await res.json()) as Record<string, unknown>;
        if (isOllama && Array.isArray(data.models)) {
          return data.models.map((m) => {
            const name = String((m as { name?: string }).name ?? "");
            return { id: name, label: name, provider: kind };
          });
        }
        if (Array.isArray(data.data)) {
          return data.data
            .map((m) => {
              const id = String((m as { id?: string }).id ?? "");
              return { id, label: id, provider: kind };
            })
            .filter((m) => m.id)
            .slice(0, 60);
        }
        return [];
      } catch {
        return [];
      }
    },

    async testConnection(config: ResolvedProfileConfig): Promise<ConnectionTestResult> {
      const start = Date.now();
      const testedAt = new Date().toISOString();
      const steps: ConnectionTestStep[] = [];

      // Step 1: Validate Server URL
      const urlCheck = validateProviderUrl(config.serverUrl);
      if (!urlCheck.ok) {
        steps.push({
          step: 1,
          title: "Kiểm tra địa chỉ máy chủ",
          status: "failed",
          detail: urlCheck.error || "URL không hợp lệ.",
        });
        return {
          ok: false,
          serverConnected: false,
          apiAuthenticated: false,
          modelReady: false,
          latencyMs: Date.now() - start,
          provider: kind,
          model: config.model,
          responsePreview: "",
          error: urlCheck.error,
          testedAt,
          steps,
        };
      }
      steps.push({
        step: 1,
        title: "Kiểm tra địa chỉ máy chủ",
        status: "passed",
        detail: urlCheck.normalized || config.serverUrl,
      });

      // Step 2 & 3: Ping models endpoint / verify auth header
      let serverConnected = false;
      let apiAuthenticated = false;
      const headers: Record<string, string> = {};
      if (config.apiKey) headers["Authorization"] = `Bearer ${config.apiKey}`;

      try {
        const probeRes = await fetchWithTimeout(buildModelsUrl(config), { headers }, 10000);
        serverConnected = true;
        steps.push({
          step: 2,
          title: "Kiểm tra Backend có phản hồi hay không",
          status: "passed",
          detail: `Máy chủ phản hồi mã HTTP ${probeRes.status}.`,
        });

        if (probeRes.status === 401 || probeRes.status === 403) {
          steps.push({
            step: 3,
            title: "Kiểm tra xác thực API",
            status: "failed",
            detail: `Xác thực thất bại (HTTP ${probeRes.status}). Vui lòng kiểm tra lại API Key.`,
          });
          return {
            ok: false,
            serverConnected: true,
            apiAuthenticated: false,
            modelReady: false,
            latencyMs: Date.now() - start,
            provider: kind,
            model: config.model,
            responsePreview: "",
            error: `Xác thực API thất bại (HTTP ${probeRes.status}).`,
            testedAt,
            steps,
          };
        }

        apiAuthenticated = true;
        steps.push({
          step: 3,
          title: "Kiểm tra xác thực API",
          status: "passed",
          detail: isOllama ? "Ollama nội bộ không yêu cầu API Key." : "Xác thực Bearer thành công.",
        });
      } catch (err) {
        const cleanErr = redactSecrets(
          err instanceof Error ? err.message : String(err),
          [config.apiKey]
        );
        steps.push({
          step: 2,
          title: "Kiểm tra Backend có phản hồi hay không",
          status: "failed",
          detail: cleanErr.slice(0, 180),
        });
        return {
          ok: false,
          serverConnected: false,
          apiAuthenticated: false,
          modelReady: false,
          latencyMs: Date.now() - start,
          provider: kind,
          model: config.model,
          responsePreview: "",
          error: `Không thể kết nối máy chủ: ${cleanErr.slice(0, 180)}`,
          testedAt,
          steps,
        };
      }

      // Step 4, 5, 6: Send short real test request
      steps.push({
        step: 4,
        title: "Kiểm tra khả năng gọi mô hình AI",
        status: "passed",
        detail: `Đang thử gọi mô hình "${config.model}".`,
      });

      try {
        const testOut = await this.generate(config, {
          prompt: "Trả lời ngắn gọn đúng một từ: OK",
          timeoutMs: Math.min(20000, config.timeoutMs),
        });
        const latencyMs = Date.now() - start;
        const okText = testOut.text.trim().length > 0;
        steps.push({
          step: 5,
          title: "Gửi yêu cầu thử nghiệm ngắn",
          status: "passed",
          detail: `Nhận phản hồi sau ${latencyMs} ms.`,
        });
        steps.push({
          step: 6,
          title: "Kiểm tra nội dung phản hồi",
          status: okText ? "passed" : "failed",
          detail: okText
            ? `Phản hồi hợp lệ: "${testOut.text.trim().slice(0, 60)}"`
            : "Mô hình trả về chuỗi rỗng.",
        });
        return {
          ok: okText,
          serverConnected,
          apiAuthenticated,
          modelReady: okText,
          latencyMs,
          provider: kind,
          model: config.model,
          responsePreview: testOut.text.trim().slice(0, 80),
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
          detail: "Mô hình không khả dụng hoặc sai tên mô hình.",
        });
        return {
          ok: false,
          serverConnected,
          apiAuthenticated,
          modelReady: false,
          latencyMs: Date.now() - start,
          provider: kind,
          model: config.model,
          responsePreview: "",
          error: cleanErr.slice(0, 220),
          testedAt,
          steps,
        };
      }
    },
  };
}

registerProviderAdapter(createOpenAICompatibleAdapter("openai"));
registerProviderAdapter(createOpenAICompatibleAdapter("openai_compatible"));
registerProviderAdapter(createOpenAICompatibleAdapter("ollama"));
registerProviderAdapter(createOpenAICompatibleAdapter("custom"));
