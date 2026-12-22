import { Router } from "express";
import {
  activateProfile,
  createProfile,
  deleteProfile,
  disconnectGateway,
  exportNonSecretConfigBackup,
  getActivePublicProfile,
  getActiveResolvedConfig,
  getGatewaySettings,
  getProviderAdapter,
  getResolvedProfileById,
  listPublicProfiles,
  PROVIDER_LABELS,
  queryUsageSummary,
  recordProfileTestResult,
  recordUsageLog,
  updateGatewaySettings,
  updateProfile,
  type ProfileRole,
  type ProviderKind,
} from "./aiProvider.ts";
import "./geminiProvider.ts";
import "./openaiProvider.ts";
import {
  authenticateUser,
  claimFirstRunAdmin,
  createUserAccount,
  getAuthBootstrapStatus,
  listPublicUsers,
  requireAdmin,
  requireAuth,
  revokeToken,
  type AuthenticatedRequest,
} from "./authMiddleware.ts";
import { createRateLimiter, redactSecrets } from "./securityMiddleware.ts";
import { getAsyncJob } from "./documentService.ts";
import {
  analyzeDocumentViaGateway,
  compareDocumentsViaGateway,
  updateLessonSnippetViaGateway,
  verifyLessonContentViaGateway,
} from "./lessonPlanService.ts";

export const apiV1Router = Router();

const authLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  label: "auth",
});

const aiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 40,
  label: "ai",
});

// ========================
// AUTH & RBAC ENDPOINTS
// ========================
apiV1Router.get("/auth/status", (_req, res) => {
  res.json(getAuthBootstrapStatus());
});

apiV1Router.post("/auth/setup", authLimiter, (req, res) => {
  const { email, password, displayName } = req.body ?? {};
  const result = claimFirstRunAdmin(String(email ?? ""), String(password ?? ""), displayName);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.status(201).json({
    token: result.token,
    user: result.user,
  });
});

apiV1Router.post("/auth/login", authLimiter, (req, res) => {
  const { email, password } = req.body ?? {};
  const result = authenticateUser(String(email ?? ""), String(password ?? ""));
  if (!result.ok) {
    res.status(401).json({ error: result.error });
    return;
  }
  res.json({
    token: result.token,
    user: result.user,
  });
});

apiV1Router.post("/auth/logout", (req, res) => {
  const auth = req.headers.authorization;
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    revokeToken(auth.slice(7).trim());
  }
  res.json({ ok: true });
});

apiV1Router.get("/auth/me", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.authUser });
});

apiV1Router.get("/auth/users", requireAdmin, (_req, res) => {
  res.json({ users: listPublicUsers() });
});

apiV1Router.post("/auth/users", requireAdmin, (req, res) => {
  const { email, password, displayName, role } = req.body ?? {};
  const validRole = role === "admin" ? "admin" : "teacher";
  const result = createUserAccount(
    String(email ?? ""),
    String(password ?? ""),
    String(displayName ?? ""),
    validRole
  );
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.status(201).json({ user: result.user });
});

// ========================
// CONFIG & PROVIDER STATUS
// ========================
apiV1Router.get("/config/status", requireAuth, (_req: AuthenticatedRequest, res) => {
  const active = getActivePublicProfile();
  const settings = getGatewaySettings();
  res.json({
    backendReachable: true,
    disconnected: settings.disconnected,
    hasActiveProvider: Boolean(active),
    activeProvider: active
      ? {
          id: active.id,
          name: active.name,
          provider: active.provider,
          providerLabel: active.providerLabel,
          model: active.model,
          hasApiKey: active.hasApiKey,
          apiKeyMasked: active.apiKeyMasked,
          keySource: active.keySource,
          connectionState: active.connectionState,
          lastTestedAt: active.lastTestedAt,
          lastLatencyMs: active.lastLatencyMs,
          lastError: active.lastError,
        }
      : null,
    settings,
    supportedProviders: Object.entries(PROVIDER_LABELS).map(([id, label]) => ({
      id,
      label,
    })),
  });
});

apiV1Router.get("/config/profiles", requireAdmin, (_req, res) => {
  res.json({
    profiles: listPublicProfiles(),
    settings: getGatewaySettings(),
  });
});

apiV1Router.post("/config/profiles", requireAdmin, (req, res) => {
  const body = req.body ?? {};
  const provider = String(body.provider ?? "gemini") as ProviderKind;
  if (!["gemini", "openai", "openai_compatible", "ollama", "custom"].includes(provider)) {
    res.status(400).json({ error: "Nhà cung cấp AI không hợp lệ." });
    return;
  }
  const role = (["primary", "backup", "testing"].includes(body.role)
    ? body.role
    : "testing") as ProfileRole;

  const result = createProfile({
    name: String(body.name ?? ""),
    provider,
    role,
    serverUrl: typeof body.serverUrl === "string" ? body.serverUrl : undefined,
    port: body.port ? Number(body.port) : null,
    apiEndpoint: typeof body.apiEndpoint === "string" ? body.apiEndpoint : undefined,
    apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
    model: String(body.model ?? ""),
    timeoutMs: body.timeoutMs ? Number(body.timeoutMs) : undefined,
  });

  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.status(201).json({
    profile: result.profile,
    profiles: listPublicProfiles(),
  });
});

apiV1Router.put("/config/profiles/:profileId", requireAdmin, (req, res) => {
  const body = req.body ?? {};
  const result = updateProfile(req.params.profileId, {
    name: typeof body.name === "string" ? body.name : undefined,
    provider: ["gemini", "openai", "openai_compatible", "ollama", "custom"].includes(
      body.provider
    )
      ? (body.provider as ProviderKind)
      : undefined,
    role: ["primary", "backup", "testing"].includes(body.role)
      ? (body.role as ProfileRole)
      : undefined,
    serverUrl: typeof body.serverUrl === "string" ? body.serverUrl : undefined,
    port: body.port === "" || body.port === null ? null : body.port ? Number(body.port) : undefined,
    apiEndpoint: typeof body.apiEndpoint === "string" ? body.apiEndpoint : undefined,
    apiKey: typeof body.apiKey === "string" && body.apiKey.trim() ? body.apiKey : undefined,
    model: typeof body.model === "string" ? body.model : undefined,
    timeoutMs: body.timeoutMs ? Number(body.timeoutMs) : undefined,
  });

  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({
    profile: result.profile,
    profiles: listPublicProfiles(),
  });
});

apiV1Router.delete("/config/profiles/:profileId", requireAdmin, (req, res) => {
  const result = deleteProfile(req.params.profileId);
  if (!result.ok) {
    res.status(404).json({ error: result.error });
    return;
  }
  res.json({
    ok: true,
    profiles: listPublicProfiles(),
    settings: getGatewaySettings(),
  });
});

apiV1Router.post("/config/profiles/:profileId/activate", requireAdmin, (req, res) => {
  const result = activateProfile(req.params.profileId);
  if (!result.ok) {
    res.status(404).json({ error: result.error });
    return;
  }
  res.json({
    profile: result.profile,
    profiles: listPublicProfiles(),
    settings: getGatewaySettings(),
  });
});

apiV1Router.post("/config/disconnect", requireAdmin, (_req, res) => {
  disconnectGateway();
  res.json({
    ok: true,
    profiles: listPublicProfiles(),
    settings: getGatewaySettings(),
  });
});

apiV1Router.post("/config/settings", requireAdmin, (req, res) => {
  const body = req.body ?? {};
  const next = updateGatewaySettings({
    timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
    maxUploadMb: typeof body.maxUploadMb === "number" ? body.maxUploadMb : undefined,
    allowFallback:
      typeof body.allowFallback === "boolean" ? body.allowFallback : undefined,
    disconnected:
      typeof body.disconnected === "boolean" ? body.disconnected : undefined,
  });
  res.json({ settings: next });
});

apiV1Router.get("/config/backup", requireAdmin, (_req, res) => {
  const backup = exportNonSecretConfigBackup();
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="giao_an_update_ai_config_backup.json"'
  );
  res.send(JSON.stringify(backup, null, 2));
});

// ========================
// MODELS LISTING
// ========================
apiV1Router.get("/models", requireAuth, async (req, res) => {
  const profileId =
    typeof req.query.profileId === "string" ? req.query.profileId : undefined;
  const resolved = profileId
    ? getResolvedProfileById(profileId)
    : getActiveResolvedConfig();

  if (!resolved) {
    res.status(404).json({ error: "Không tìm thấy cấu hình máy chủ AI." });
    return;
  }

  try {
    const adapter = getProviderAdapter(resolved.provider);
    const models = await adapter.listModels(resolved);
    res.json({
      provider: resolved.provider,
      models,
    });
  } catch (err) {
    res.status(500).json({
      error: redactSecrets(err instanceof Error ? err.message : String(err), [
        resolved.apiKey,
      ]),
    });
  }
});

// ========================
// REQUIRED AI GATEWAY ROUTES
// ========================
apiV1Router.post(
  "/ai/test-connection",
  requireAdmin,
  aiLimiter,
  async (req: AuthenticatedRequest, res) => {
    const profileId =
      typeof req.body?.profileId === "string" ? req.body.profileId : undefined;
    const resolved = profileId
      ? getResolvedProfileById(profileId)
      : getActiveResolvedConfig();

    if (!resolved) {
      res.status(404).json({ error: "Chưa có cấu hình máy chủ AI để kiểm tra." });
      return;
    }

    try {
      const adapter = getProviderAdapter(resolved.provider);
      const result = await adapter.testConnection(resolved);
      recordProfileTestResult(resolved.id, result);
      recordUsageLog({
        accountEmail: req.authUser?.email || "admin",
        action: "test_connection",
        provider: resolved.provider,
        model: resolved.model,
        documentsProcessed: 0,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        latencyMs: result.latencyMs,
        costUsd: null,
        success: result.ok,
        error: result.error,
      });
      res.json({
        result,
        profiles: listPublicProfiles(),
      });
    } catch (err) {
      const clean = redactSecrets(err instanceof Error ? err.message : String(err), [
        resolved.apiKey,
      ]);
      res.status(500).json({ error: clean });
    }
  }
);

apiV1Router.post(
  "/ai/analyze-document",
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const documentName =
      typeof req.body?.documentName === "string" ? req.body.documentName.trim() : "Tai_lieu";
    if (!text) {
      res.status(400).json({ error: "Thiếu nội dung văn bản (text) cần phân tích." });
      return;
    }

    try {
      const result = await analyzeDocumentViaGateway(
        text,
        documentName,
        req.authUser?.email || "unknown"
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Lỗi phân tích tài liệu qua AI Gateway.",
      });
    }
  }
);

apiV1Router.post(
  "/ai/compare-documents",
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res) => {
    const oldText = typeof req.body?.oldText === "string" ? req.body.oldText.trim() : "";
    const referenceText =
      typeof req.body?.referenceText === "string" ? req.body.referenceText.trim() : "";
    if (!oldText || !referenceText) {
      res.status(400).json({
        error: "Cần cung cấp đầy đủ oldText (giáo án cũ) và referenceText (SGK/tài liệu mới).",
      });
      return;
    }

    try {
      const result = await compareDocumentsViaGateway(
        oldText,
        referenceText,
        req.authUser?.email || "unknown"
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Lỗi đối chiếu tài liệu qua AI Gateway.",
      });
    }
  }
);

apiV1Router.post(
  "/ai/update-lesson-plan",
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res) => {
    const oldSnippet =
      typeof req.body?.oldSnippet === "string" ? req.body.oldSnippet.trim() : "";
    const referenceText =
      typeof req.body?.referenceText === "string" ? req.body.referenceText.trim() : "";
    if (!oldSnippet || !referenceText) {
      res.status(400).json({
        error: "Cần cung cấp oldSnippet và referenceText làm căn cứ cập nhật.",
      });
      return;
    }

    try {
      const result = await updateLessonSnippetViaGateway(
        oldSnippet,
        referenceText,
        req.authUser?.email || "unknown"
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Lỗi cập nhật giáo án qua AI Gateway.",
      });
    }
  }
);

apiV1Router.post(
  "/ai/verify-content",
  requireAuth,
  aiLimiter,
  async (req: AuthenticatedRequest, res) => {
    const updatedContent =
      typeof req.body?.updatedContent === "string" ? req.body.updatedContent.trim() : "";
    const referenceText =
      typeof req.body?.referenceText === "string" ? req.body.referenceText.trim() : "";
    if (!updatedContent || !referenceText) {
      res.status(400).json({
        error: "Cần cung cấp updatedContent và referenceText để kiểm chứng.",
      });
      return;
    }

    try {
      const result = await verifyLessonContentViaGateway(
        updatedContent,
        referenceText,
        req.authUser?.email || "unknown"
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Lỗi kiểm chứng nội dung qua AI Gateway.",
      });
    }
  }
);

// ========================
// USAGE, COST & JOBS
// ========================
apiV1Router.get("/usage", requireAuth, (req: AuthenticatedRequest, res) => {
  const from = typeof req.query.from === "string" ? req.query.from : undefined;
  const to = typeof req.query.to === "string" ? req.query.to : undefined;
  const period = req.query.period === "month" ? "month" : "day";
  // Non-admins can only view their own account usage
  const account =
    req.authUser?.role === "admin"
      ? typeof req.query.account === "string"
        ? req.query.account
        : undefined
      : req.authUser?.email;

  res.json(queryUsageSummary({ from, to, account, period }));
});

apiV1Router.get("/jobs/:jobId", requireAuth, (req: AuthenticatedRequest, res) => {
  const job = getAsyncJob(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: "Không tìm thấy tác vụ." });
    return;
  }
  if (req.authUser?.role !== "admin" && job.ownerEmail !== req.authUser?.email) {
    res.status(403).json({ error: "Không có quyền xem tác vụ này." });
    return;
  }
  res.json(job);
});
