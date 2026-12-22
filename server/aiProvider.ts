import crypto from "crypto";
import { maskApiKey, redactSecrets, validateProviderUrl } from "./securityMiddleware.ts";

export type ProviderKind =
  | "gemini"
  | "openai"
  | "openai_compatible"
  | "ollama"
  | "custom";

export type ProfileRole = "primary" | "backup" | "testing";

export interface ProviderProfileInput {
  name: string;
  provider: ProviderKind;
  role: ProfileRole;
  serverUrl?: string;
  port?: number | null;
  apiEndpoint?: string;
  apiKey?: string; // If omitted on update, keep existing encrypted key
  model: string;
  timeoutMs?: number;
}

export interface ProviderProfilePublic {
  id: string;
  name: string;
  provider: ProviderKind;
  providerLabel: string;
  role: ProfileRole;
  serverUrl: string;
  port: number | null;
  apiEndpoint: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  keySource: "profile" | "env" | "none";
  model: string;
  timeoutMs: number;
  isActive: boolean;
  connectionState: "connected" | "disconnected" | "error" | "untested";
  lastTestedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

export interface StoredProfileInternal {
  id: string;
  name: string;
  provider: ProviderKind;
  role: ProfileRole;
  serverUrl: string;
  port: number | null;
  apiEndpoint: string;
  encryptedApiKey: string; // AES-256-GCM ciphertext (iv:tag:data)
  keySource: "profile" | "env" | "none";
  model: string;
  timeoutMs: number;
  connectionState: "connected" | "disconnected" | "error" | "untested";
  lastTestedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

export interface AIRequestOptions {
  systemInstruction?: string;
  prompt: string;
  inlineAttachments?: Array<{
    type: "image" | "document";
    mimeType: string;
    dataBase64: string;
  }>;
  jsonSchema?: Record<string, unknown>;
  expectJson?: boolean;
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  timeoutMs?: number;
}

export interface AIResponseResult {
  text: string;
  provider: ProviderKind;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null; // Null unless a verified pricing entry exists
}

export interface ConnectionTestStep {
  step: number;
  title: string;
  status: "passed" | "failed" | "skipped";
  detail: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  serverConnected: boolean;
  apiAuthenticated: boolean;
  modelReady: boolean;
  latencyMs: number;
  provider: ProviderKind;
  model: string;
  responsePreview: string;
  error?: string;
  testedAt: string;
  steps: ConnectionTestStep[];
}

export interface ModelInfo {
  id: string;
  label: string;
  provider: ProviderKind;
  contextHint?: string;
}

export interface AIProviderAdapter {
  readonly kind: ProviderKind;
  generate(
    config: ResolvedProfileConfig,
    options: AIRequestOptions
  ): Promise<AIResponseResult>;
  listModels(config: ResolvedProfileConfig): Promise<ModelInfo[]>;
  testConnection(config: ResolvedProfileConfig): Promise<ConnectionTestResult>;
}

export interface ResolvedProfileConfig {
  id: string;
  name: string;
  provider: ProviderKind;
  role: ProfileRole;
  serverUrl: string;
  port: number | null;
  apiEndpoint: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface UsageLogEntry {
  id: string;
  timestamp: string;
  accountEmail: string;
  action:
    | "analyze_document"
    | "compare_documents"
    | "update_lesson_plan"
    | "verify_content"
    | "test_connection";
  provider: ProviderKind;
  model: string;
  documentsProcessed: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  latencyMs: number;
  costUsd: number | null;
  success: boolean;
  error?: string;
}

export interface SystemGatewaySettings {
  timeoutMs: number;
  maxUploadMb: number;
  allowFallback: boolean; // Must be explicitly enabled by admin!
  disconnected: boolean;
}

export const PROVIDER_LABELS: Record<ProviderKind, string> = {
  gemini: "Google Gemini API",
  openai: "OpenAI API",
  openai_compatible: "Tương thích OpenAI (vLLM/LiteLLM/Proxy)",
  ollama: "Ollama (Máy chủ nội bộ)",
  custom: "Máy chủ AI tự triển khai",
};

// Runtime AES-256-GCM key derived from CONFIG_ENCRYPTION_KEY or random 32-byte key per boot
const rawEncSecret = (process.env.CONFIG_ENCRYPTION_KEY ?? "").trim();
const ENC_KEY = rawEncSecret
  ? crypto.createHash("sha256").update(rawEncSecret).digest()
  : crypto.randomBytes(32);

function encryptSecret(plain: string): string {
  if (!plain) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptSecret(payload: string): string {
  if (!payload) return "";
  const [ivB64, tagB64, dataB64] = payload.split(":");
  if (!ivB64 || !tagB64 || !dataB64) return "";
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      ENC_KEY,
      Buffer.from(ivB64, "base64")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return "";
  }
}

// Adapter registry (lazy-registered by geminiProvider & openaiProvider to avoid circular imports)
const adapterRegistry = new Map<ProviderKind, AIProviderAdapter>();

export function registerProviderAdapter(adapter: AIProviderAdapter) {
  adapterRegistry.set(adapter.kind, adapter);
}

export function getProviderAdapter(kind: ProviderKind): AIProviderAdapter {
  const adapter = adapterRegistry.get(kind);
  if (!adapter) {
    throw new Error(`Nhà cung cấp "${kind}" chưa được đăng ký adapter.`);
  }
  return adapter;
}

// In-memory store (backed by environment variables on boot)
const profiles = new Map<string, StoredProfileInternal>();
let activeProfileId = "env-gemini-primary";
const usageLogs: UsageLogEntry[] = [];

const gatewaySettings: SystemGatewaySettings = {
  timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 60000,
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 25,
  allowFallback: false, // STRICT: never automatically fail over unless admin enables!
  disconnected: false,
};

function defaultEndpointFor(provider: ProviderKind): { serverUrl: string; apiEndpoint: string } {
  switch (provider) {
    case "gemini":
      return {
        serverUrl: "https://generativelanguage.googleapis.com",
        apiEndpoint: "/v1beta/interactions",
      };
    case "openai":
      return {
        serverUrl: "https://api.openai.com",
        apiEndpoint: "/v1/chat/completions",
      };
    case "ollama":
      return {
        serverUrl: (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, ""),
        apiEndpoint: "/api/chat",
      };
    case "openai_compatible":
    case "custom":
      return {
        serverUrl: (process.env.OPENAI_BASE_URL || "").replace(/\/+$/, ""),
        apiEndpoint: "/v1/chat/completions",
      };
  }
}

function defaultModelFor(provider: ProviderKind): string {
  switch (provider) {
    case "gemini":
      return (process.env.DEFAULT_AI_MODEL || "gemini-helium").trim();
    case "openai":
      return "gpt-4o-mini";
    case "ollama":
      return "qwen2.5:14b";
    default:
      return "gpt-4o-mini";
  }
}

function seedEnvProfiles() {
  const defaultKind = (
    ["gemini", "openai", "openai_compatible", "ollama", "custom"].includes(
      String(process.env.DEFAULT_AI_PROVIDER)
    )
      ? process.env.DEFAULT_AI_PROVIDER
      : "gemini"
  ) as ProviderKind;

  const geminiEnvKey = (process.env.GEMINI_API_KEY ?? "").trim();
  const geminiDefaults = defaultEndpointFor("gemini");
  profiles.set("env-gemini-primary", {
    id: "env-gemini-primary",
    name: "Google Gemini (Biến môi trường)",
    provider: "gemini",
    role: defaultKind === "gemini" ? "primary" : "backup",
    serverUrl: geminiDefaults.serverUrl,
    port: null,
    apiEndpoint: geminiDefaults.apiEndpoint,
    encryptedApiKey: "",
    keySource: geminiEnvKey ? "env" : "none",
    model: defaultKind === "gemini" ? defaultModelFor("gemini") : "gemini-helium",
    timeoutMs: gatewaySettings.timeoutMs,
    connectionState: "untested",
    lastTestedAt: null,
    lastLatencyMs: null,
    lastError: null,
  });

  if ((process.env.OPENAI_API_KEY ?? "").trim()) {
    const oaiDefaults = defaultEndpointFor("openai");
    profiles.set("env-openai", {
      id: "env-openai",
      name: "OpenAI (Biến môi trường)",
      provider: "openai",
      role: defaultKind === "openai" ? "primary" : "backup",
      serverUrl: oaiDefaults.serverUrl,
      port: null,
      apiEndpoint: oaiDefaults.apiEndpoint,
      encryptedApiKey: "",
      keySource: "env",
      model: defaultKind === "openai" ? defaultModelFor("openai") : "gpt-4o-mini",
      timeoutMs: gatewaySettings.timeoutMs,
      connectionState: "untested",
      lastTestedAt: null,
      lastLatencyMs: null,
      lastError: null,
    });
    if (defaultKind === "openai") activeProfileId = "env-openai";
  }

  if ((process.env.OLLAMA_BASE_URL ?? "").trim()) {
    const ollamaDefaults = defaultEndpointFor("ollama");
    profiles.set("env-ollama", {
      id: "env-ollama",
      name: "Ollama (Biến môi trường)",
      provider: "ollama",
      role: defaultKind === "ollama" ? "primary" : "testing",
      serverUrl: ollamaDefaults.serverUrl,
      port: null,
      apiEndpoint: ollamaDefaults.apiEndpoint,
      encryptedApiKey: "",
      keySource: "none",
      model: defaultKind === "ollama" ? defaultModelFor("ollama") : "qwen2.5:14b",
      timeoutMs: gatewaySettings.timeoutMs,
      connectionState: "untested",
      lastTestedAt: null,
      lastLatencyMs: null,
      lastError: null,
    });
    if (defaultKind === "ollama") activeProfileId = "env-ollama";
  }
}

seedEnvProfiles();

function resolveRawApiKey(profile: StoredProfileInternal): string {
  if (profile.encryptedApiKey) {
    return decryptSecret(profile.encryptedApiKey);
  }
  if (profile.id === "env-gemini-primary" || (profile.provider === "gemini" && profile.keySource === "env")) {
    return (process.env.GEMINI_API_KEY ?? "").trim();
  }
  if (profile.id === "env-openai" || (profile.provider === "openai" && profile.keySource === "env")) {
    return (process.env.OPENAI_API_KEY ?? "").trim();
  }
  return "";
}

function buildResolvedConfig(profile: StoredProfileInternal): ResolvedProfileConfig {
  let effectiveUrl = profile.serverUrl;
  if (profile.port && effectiveUrl) {
    try {
      const parsed = new URL(effectiveUrl);
      parsed.port = String(profile.port);
      effectiveUrl = parsed.toString().replace(/\/+$/, "");
    } catch {
      // keep original
    }
  }
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    role: profile.role,
    serverUrl: effectiveUrl,
    port: profile.port,
    apiEndpoint: profile.apiEndpoint,
    apiKey: resolveRawApiKey(profile),
    model: profile.model,
    timeoutMs: profile.timeoutMs || gatewaySettings.timeoutMs,
  };
}

function toPublicProfile(profile: StoredProfileInternal): ProviderProfilePublic {
  const rawKey = resolveRawApiKey(profile);
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    providerLabel: PROVIDER_LABELS[profile.provider],
    role: profile.role,
    serverUrl: profile.serverUrl,
    port: profile.port,
    apiEndpoint: profile.apiEndpoint,
    hasApiKey: Boolean(rawKey),
    apiKeyMasked: rawKey ? maskApiKey(rawKey) : "",
    keySource: profile.encryptedApiKey ? "profile" : rawKey ? "env" : "none",
    model: profile.model,
    timeoutMs: profile.timeoutMs,
    isActive: profile.id === activeProfileId && !gatewaySettings.disconnected,
    connectionState: gatewaySettings.disconnected
      ? "disconnected"
      : profile.connectionState,
    lastTestedAt: profile.lastTestedAt,
    lastLatencyMs: profile.lastLatencyMs,
    lastError: profile.lastError ? redactSecrets(profile.lastError, [rawKey]) : null,
  };
}

export function getGatewaySettings(): SystemGatewaySettings {
  return { ...gatewaySettings };
}

export function updateGatewaySettings(patch: Partial<SystemGatewaySettings>): SystemGatewaySettings {
  if (typeof patch.timeoutMs === "number" && patch.timeoutMs >= 5000 && patch.timeoutMs <= 300000) {
    gatewaySettings.timeoutMs = Math.round(patch.timeoutMs);
  }
  if (typeof patch.maxUploadMb === "number" && patch.maxUploadMb >= 1 && patch.maxUploadMb <= 100) {
    gatewaySettings.maxUploadMb = Math.round(patch.maxUploadMb);
  }
  if (typeof patch.allowFallback === "boolean") {
    gatewaySettings.allowFallback = patch.allowFallback;
  }
  if (typeof patch.disconnected === "boolean") {
    gatewaySettings.disconnected = patch.disconnected;
  }
  return { ...gatewaySettings };
}

export function listPublicProfiles(): ProviderProfilePublic[] {
  return Array.from(profiles.values()).map(toPublicProfile);
}

export function getActivePublicProfile(): ProviderProfilePublic | null {
  const p = profiles.get(activeProfileId);
  return p ? toPublicProfile(p) : null;
}

export function getActiveResolvedConfig(): ResolvedProfileConfig | null {
  const p = profiles.get(activeProfileId);
  return p ? buildResolvedConfig(p) : null;
}

export function getResolvedProfileById(id: string): ResolvedProfileConfig | null {
  const p = profiles.get(id);
  return p ? buildResolvedConfig(p) : null;
}

export function createProfile(input: ProviderProfileInput): {
  ok: boolean;
  profile?: ProviderProfilePublic;
  error?: string;
} {
  const defaults = defaultEndpointFor(input.provider);
  const rawServerUrl = (input.serverUrl || defaults.serverUrl).trim();
  if (rawServerUrl) {
    const check = validateProviderUrl(rawServerUrl);
    if (!check.ok) return { ok: false, error: check.error };
  } else if (input.provider !== "gemini" && input.provider !== "openai") {
    return {
      ok: false,
      error: "Vui lòng nhập địa chỉ máy chủ (Server URL) cho nhà cung cấp tự triển khai.",
    };
  }

  const id = crypto.randomUUID();
  const rawKey = (input.apiKey ?? "").trim();
  const profile: StoredProfileInternal = {
    id,
    name: (input.name || PROVIDER_LABELS[input.provider]).trim(),
    provider: input.provider,
    role: input.role || "testing",
    serverUrl: rawServerUrl || defaults.serverUrl,
    port: input.port ? Number(input.port) : null,
    apiEndpoint: (input.apiEndpoint || defaults.apiEndpoint).trim(),
    encryptedApiKey: rawKey ? encryptSecret(rawKey) : "",
    keySource: rawKey ? "profile" : "none",
    model: (input.model || defaultModelFor(input.provider)).trim(),
    timeoutMs:
      typeof input.timeoutMs === "number" && input.timeoutMs >= 5000
        ? Math.min(300000, Math.round(input.timeoutMs))
        : gatewaySettings.timeoutMs,
    connectionState: "untested",
    lastTestedAt: null,
    lastLatencyMs: null,
    lastError: null,
  };
  profiles.set(id, profile);
  if (profile.role === "primary" && profiles.size === 1) {
    activeProfileId = id;
    gatewaySettings.disconnected = false;
  }
  return { ok: true, profile: toPublicProfile(profile) };
}

export function updateProfile(
  id: string,
  input: Partial<ProviderProfileInput>
): { ok: boolean; profile?: ProviderProfilePublic; error?: string } {
  const existing = profiles.get(id);
  if (!existing) return { ok: false, error: "Không tìm thấy cấu hình API." };

  const nextProvider = input.provider ?? existing.provider;
  const nextServerUrl =
    input.serverUrl !== undefined ? input.serverUrl.trim() : existing.serverUrl;
  if (nextServerUrl) {
    const check = validateProviderUrl(nextServerUrl);
    if (!check.ok) return { ok: false, error: check.error };
  }

  existing.provider = nextProvider;
  if (input.name !== undefined) existing.name = input.name.trim() || existing.name;
  if (input.role !== undefined) existing.role = input.role;
  existing.serverUrl = nextServerUrl;
  if (input.port !== undefined) existing.port = input.port ? Number(input.port) : null;
  if (input.apiEndpoint !== undefined)
    existing.apiEndpoint = input.apiEndpoint.trim() || existing.apiEndpoint;
  if (input.model !== undefined) existing.model = input.model.trim() || existing.model;
  if (typeof input.timeoutMs === "number" && input.timeoutMs >= 5000) {
    existing.timeoutMs = Math.min(300000, Math.round(input.timeoutMs));
  }
  if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
    existing.encryptedApiKey = encryptSecret(input.apiKey.trim());
    existing.keySource = "profile";
  }

  // Must re-test connection after changing settings
  existing.connectionState = "untested";
  existing.lastError = null;
  return { ok: true, profile: toPublicProfile(existing) };
}

export function deleteProfile(id: string): { ok: boolean; error?: string } {
  if (!profiles.has(id)) return { ok: false, error: "Không tìm thấy cấu hình API." };
  if (profiles.size === 1) {
    // Allow clearing stored API key instead of leaving zero records
    const only = profiles.get(id)!;
    only.encryptedApiKey = "";
    only.keySource = "none";
    only.connectionState = "disconnected";
    only.lastError = "Đã xóa API Key khỏi cấu hình.";
    gatewaySettings.disconnected = true;
    return { ok: true };
  }
  profiles.delete(id);
  if (activeProfileId === id) {
    const next = Array.from(profiles.keys())[0];
    activeProfileId = next;
  }
  return { ok: true };
}

export function activateProfile(id: string): {
  ok: boolean;
  profile?: ProviderProfilePublic;
  error?: string;
} {
  const existing = profiles.get(id);
  if (!existing) return { ok: false, error: "Không tìm thấy cấu hình API." };
  activeProfileId = id;
  gatewaySettings.disconnected = false;
  return { ok: true, profile: toPublicProfile(existing) };
}

export function disconnectGateway() {
  gatewaySettings.disconnected = true;
  const current = profiles.get(activeProfileId);
  if (current) current.connectionState = "disconnected";
}

export function recordProfileTestResult(id: string, result: ConnectionTestResult) {
  const profile = profiles.get(id);
  if (!profile) return;
  profile.lastTestedAt = result.testedAt;
  profile.lastLatencyMs = result.latencyMs;
  if (result.ok) {
    profile.connectionState = "connected";
    profile.lastError = null;
  } else {
    profile.connectionState = "error";
    profile.lastError = result.error
      ? redactSecrets(result.error, [resolveRawApiKey(profile)])
      : "Kiểm tra kết nối thất bại.";
  }
}

export function recordUsageLog(entry: Omit<UsageLogEntry, "id" | "timestamp">) {
  usageLogs.unshift({
    ...entry,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    error: entry.error ? redactSecrets(entry.error) : undefined,
  });
  if (usageLogs.length > 500) usageLogs.length = 500;
}

export function queryUsageSummary(filters: {
  from?: string;
  to?: string;
  account?: string;
  period?: "day" | "month";
}) {
  const fromTs = filters.from ? Date.parse(filters.from) : null;
  const toTs = filters.to ? Date.parse(filters.to) + 86400000 - 1 : null;
  const accFilter = (filters.account || "").trim().toLowerCase();

  const matched = usageLogs.filter((log) => {
    const t = Date.parse(log.timestamp);
    if (fromTs && !Number.isNaN(fromTs) && t < fromTs) return false;
    if (toTs && !Number.isNaN(toTs) && t > toTs) return false;
    if (accFilter && log.accountEmail.toLowerCase() !== accFilter) return false;
    return true;
  });

  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let totalLatency = 0;
  let documentsProcessed = 0;
  let analysisCount = 0;
  let hasAnyCostData = false;
  let costUsdSum = 0;

  for (const log of matched) {
    if (typeof log.inputTokens === "number") inputTokens += log.inputTokens;
    if (typeof log.outputTokens === "number") outputTokens += log.outputTokens;
    if (typeof log.totalTokens === "number") totalTokens += log.totalTokens;
    totalLatency += log.latencyMs;
    documentsProcessed += log.documentsProcessed;
    if (log.action === "analyze_document" || log.action === "compare_documents") {
      analysisCount++;
    }
    if (typeof log.costUsd === "number") {
      hasAnyCostData = true;
      costUsdSum += log.costUsd;
    }
  }

  return {
    totalCalls: matched.length,
    documentsProcessed,
    analysisCount,
    inputTokens,
    outputTokens,
    totalTokens,
    avgLatencyMs: matched.length > 0 ? Math.round(totalLatency / matched.length) : 0,
    estimatedCostUsd: hasAnyCostData ? Number(costUsdSum.toFixed(6)) : null,
    logs: matched.slice(0, 100),
    accounts: Array.from(new Set(usageLogs.map((l) => l.accountEmail))).sort(),
  };
}

/**
 * Execute an AI call via the active profile adapter.
 * STRICT: Fails closed if disconnected or API key missing.
 * Fails over to backup profile ONLY when admin explicitly enabled allowFallback === true.
 */
export async function executeWithActiveProvider(
  options: AIRequestOptions,
  meta: {
    action: UsageLogEntry["action"];
    accountEmail?: string;
    documentsProcessed?: number;
  }
): Promise<AIResponseResult> {
  if (gatewaySettings.disconnected) {
    throw new Error(
      "Kết nối máy chủ AI đang ở trạng thái NGẮT KẾT NỐI. Vui lòng kết nối lại trong mục Cài đặt hệ thống."
    );
  }

  const primary = profiles.get(activeProfileId);
  if (!primary) {
    throw new Error(
      "Chưa có cấu hình máy chủ AI đang hoạt động. Vui lòng cấu hình trong mục Cài đặt hệ thống."
    );
  }

  const runProfile = async (profile: StoredProfileInternal): Promise<AIResponseResult> => {
    const resolved = buildResolvedConfig(profile);
    if (profile.provider !== "ollama" && profile.provider !== "custom" && !resolved.apiKey) {
      throw new Error(
        `Chưa cấu hình API Key cho "${profile.name}" (${PROVIDER_LABELS[profile.provider]}). Hệ thống không tự động dùng dữ liệu giả lập.`
      );
    }
    const adapter = getProviderAdapter(profile.provider);
    const result = await adapter.generate(resolved, options);
    profile.connectionState = "connected";
    profile.lastLatencyMs = result.latencyMs;
    recordUsageLog({
      accountEmail: meta.accountEmail || "guest-session",
      action: meta.action,
      provider: result.provider,
      model: result.model,
      documentsProcessed: meta.documentsProcessed ?? 0,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      totalTokens: result.totalTokens,
      latencyMs: result.latencyMs,
      costUsd: result.costUsd,
      success: true,
    });
    return result;
  };

  try {
    return await runProfile(primary);
  } catch (primaryErr) {
    const cleanPrimaryMsg = redactSecrets(
      primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
      [resolveRawApiKey(primary)]
    );
    primary.lastError = cleanPrimaryMsg;
    recordUsageLog({
      accountEmail: meta.accountEmail || "guest-session",
      action: meta.action,
      provider: primary.provider,
      model: primary.model,
      documentsProcessed: meta.documentsProcessed ?? 0,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      latencyMs: 0,
      costUsd: null,
      success: false,
      error: cleanPrimaryMsg,
    });

    // ONLY fail over when admin explicitly permitted fallback!
    if (gatewaySettings.allowFallback) {
      const backup = Array.from(profiles.values()).find(
        (p) => p.id !== primary.id && p.role === "backup"
      );
      if (backup) {
        return runProfile(backup);
      }
    }

    throw new Error(cleanPrimaryMsg);
  }
}

export function exportNonSecretConfigBackup() {
  return {
    exportedAt: new Date().toISOString(),
    note: "Bản sao lưu KHÔNG chứa API Key thô để đảm bảo an toàn bí mật.",
    settings: getGatewaySettings(),
    activeProfileId,
    profiles: listPublicProfiles(),
  };
}
