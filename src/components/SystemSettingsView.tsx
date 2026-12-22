import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  PowerOff,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  XCircle,
} from "lucide-react";

export interface AuthUserPublic {
  id: string;
  email: string;
  displayName: string;
  role: "admin" | "teacher";
  createdAt: string;
}

type ProviderKind =
  | "gemini"
  | "openai"
  | "openai_compatible"
  | "ollama"
  | "custom";

type ProfileRole = "primary" | "backup" | "testing";

interface ProviderProfilePublic {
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

interface SystemGatewaySettings {
  timeoutMs: number;
  maxUploadMb: number;
  allowFallback: boolean;
  disconnected: boolean;
}

interface ConnectionTestStep {
  step: number;
  title: string;
  status: "passed" | "failed" | "skipped";
  detail: string;
}

interface ConnectionTestResult {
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

interface UsageLogEntry {
  id: string;
  timestamp: string;
  accountEmail: string;
  action: string;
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

interface UsageSummary {
  totalCalls: number;
  documentsProcessed: number;
  analysisCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  avgLatencyMs: number;
  estimatedCostUsd: number | null;
  logs: UsageLogEntry[];
  accounts: string[];
}

interface ModelInfo {
  id: string;
  label: string;
  provider: ProviderKind;
  contextHint?: string;
}

interface SystemSettingsViewProps {
  authToken: string | null;
  authUser: AuthUserPublic | null;
  onAuthChange: (token: string | null, user: AuthUserPublic | null) => void;
}

const PROVIDER_DEFAULTS: Record<
  ProviderKind,
  { serverUrl: string; apiEndpoint: string; model: string; label: string }
> = {
  gemini: {
    serverUrl: "https://generativelanguage.googleapis.com",
    apiEndpoint: "/v1beta/interactions",
    model: "gemini-helium",
    label: "Google Gemini API",
  },
  openai: {
    serverUrl: "https://api.openai.com",
    apiEndpoint: "/v1/chat/completions",
    model: "gpt-4o-mini",
    label: "OpenAI API",
  },
  openai_compatible: {
    serverUrl: "",
    apiEndpoint: "/v1/chat/completions",
    model: "gpt-4o-mini",
    label: "Tương thích OpenAI (vLLM/LiteLLM/Proxy)",
  },
  ollama: {
    serverUrl: "http://127.0.0.1:11434",
    apiEndpoint: "/api/chat",
    model: "qwen2.5:14b",
    label: "Ollama (Máy chủ nội bộ)",
  },
  custom: {
    serverUrl: "",
    apiEndpoint: "/v1/chat/completions",
    model: "custom-model",
    label: "Máy chủ AI tự triển khai",
  },
};

const ROLE_LABELS: Record<ProfileRole, string> = {
  primary: "Chính (Primary)",
  backup: "Dự phòng (Backup)",
  testing: "Thử nghiệm (Testing)",
};

const ACTION_LABELS: Record<string, string> = {
  analyze_document: "Phân tích tài liệu",
  compare_documents: "Đối chiếu tài liệu",
  update_lesson_plan: "Cập nhật giáo án",
  verify_content: "Kiểm chứng nội dung",
  test_connection: "Kiểm tra kết nối",
};

const CONNECTION_LABELS: Record<
  ProviderProfilePublic["connectionState"],
  { text: string; className: string }
> = {
  connected: { text: "Đã kết nối", className: "text-emerald-700" },
  disconnected: { text: "Ngắt kết nối", className: "text-slate-600" },
  error: { text: "Lỗi kết nối", className: "text-red-700" },
  untested: { text: "Chưa kiểm tra", className: "text-amber-700" },
};

export function SystemSettingsView({
  authToken,
  authUser,
  onAuthChange,
}: SystemSettingsViewProps) {
  // Bootstrap auth status
  const [authStatus, setAuthStatus] = useState<{
    adminConfigured: boolean;
    needsFirstRunSetup: boolean;
    configuredViaEnv: boolean;
  } | null>(null);

  // Auth form fields (never persisted in localStorage/sessionStorage)
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authDisplayName, setAuthDisplayName] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Gateway & profiles state
  const [configStatus, setConfigStatus] = useState<{
    disconnected: boolean;
    activeProvider: Partial<ProviderProfilePublic> | null;
    settings: SystemGatewaySettings;
  } | null>(null);
  const [profiles, setProfiles] = useState<ProviderProfilePublic[]>([]);
  const [settings, setSettings] = useState<SystemGatewaySettings>({
    timeoutMs: 60000,
    maxUploadMb: 25,
    allowFallback: false,
    disconnected: false,
  });

  // Profile editor state
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formProvider, setFormProvider] = useState<ProviderKind>("gemini");
  const [formRole, setFormRole] = useState<ProfileRole>("primary");
  const [formServerUrl, setFormServerUrl] = useState(PROVIDER_DEFAULTS.gemini.serverUrl);
  const [formPort, setFormPort] = useState("");
  const [formApiEndpoint, setFormApiEndpoint] = useState(PROVIDER_DEFAULTS.gemini.apiEndpoint);
  const [formApiKey, setFormApiKey] = useState("");
  const [formModel, setFormModel] = useState(PROVIDER_DEFAULTS.gemini.model);
  const [formTimeoutMs, setFormTimeoutMs] = useState("60000");
  const [formMaxUploadMb, setFormMaxUploadMb] = useState("25");
  const [formAllowFallback, setFormAllowFallback] = useState(false);
  const [availableModels, setAvailableModels] = useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);

  // Feedback & actions
  const [notice, setNotice] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Admin user creation
  const [usersList, setUsersList] = useState<AuthUserPublic[]>([]);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState<"teacher" | "admin">("teacher");

  // Usage & cost table
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [usageFrom, setUsageFrom] = useState("");
  const [usageTo, setUsageTo] = useState("");
  const [usagePeriod, setUsagePeriod] = useState<"day" | "month">("day");
  const [usageAccount, setUsageAccount] = useState("");
  const [loadingUsage, setLoadingUsage] = useState(false);

  const authHeaders = useCallback((): HeadersInit => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    return headers;
  }, [authToken]);

  const loadAuthBootstrap = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/auth/status");
      if (res.ok) {
        setAuthStatus(await res.json());
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const populateFormFromProfile = useCallback(
    (p: ProviderProfilePublic | null, currentSettings?: SystemGatewaySettings) => {
      if (!p) {
        setEditingProfileId(null);
        setFormName("");
        setFormProvider("gemini");
        setFormRole("testing");
        setFormServerUrl(PROVIDER_DEFAULTS.gemini.serverUrl);
        setFormPort("");
        setFormApiEndpoint(PROVIDER_DEFAULTS.gemini.apiEndpoint);
        setFormApiKey("");
        setFormModel(PROVIDER_DEFAULTS.gemini.model);
        setFormTimeoutMs(String(currentSettings?.timeoutMs ?? 60000));
        return;
      }
      setEditingProfileId(p.id);
      setFormName(p.name);
      setFormProvider(p.provider);
      setFormRole(p.role);
      setFormServerUrl(p.serverUrl);
      setFormPort(p.port ? String(p.port) : "");
      setFormApiEndpoint(p.apiEndpoint);
      setFormApiKey(""); // NEVER populate API key in frontend state
      setFormModel(p.model);
      setFormTimeoutMs(String(p.timeoutMs));
    },
    []
  );

  const loadAuthenticatedData = useCallback(async () => {
    if (!authToken || !authUser) return;

    try {
      const statusRes = await fetch("/api/v1/config/status", {
        headers: authHeaders(),
      });
      if (statusRes.status === 401) {
        onAuthChange(null, null);
        return;
      }
      if (statusRes.ok) {
        const sData = await statusRes.json();
        setConfigStatus(sData);
        setSettings(sData.settings);
        setFormMaxUploadMb(String(sData.settings.maxUploadMb));
        setFormAllowFallback(Boolean(sData.settings.allowFallback));
      }

      if (authUser.role === "admin") {
        const [profRes, usersRes] = await Promise.all([
          fetch("/api/v1/config/profiles", { headers: authHeaders() }),
          fetch("/api/v1/auth/users", { headers: authHeaders() }),
        ]);
        if (profRes.ok) {
          const pData = await profRes.json();
          const list = (pData.profiles ?? []) as ProviderProfilePublic[];
          setProfiles(list);
          setSettings(pData.settings);
          setFormMaxUploadMb(String(pData.settings.maxUploadMb));
          setFormAllowFallback(Boolean(pData.settings.allowFallback));
          const active = list.find((item) => item.isActive) ?? list[0] ?? null;
          setEditingProfileId((prev) => {
            if (prev && list.some((i) => i.id === prev)) return prev;
            populateFormFromProfile(active, pData.settings);
            return active?.id ?? null;
          });
        }
        if (usersRes.ok) {
          const uData = await usersRes.json();
          setUsersList(uData.users ?? []);
        }
      }
    } catch {
      setNotice({
        type: "error",
        text: "Không thể tải dữ liệu cấu hình từ máy chủ Backend.",
      });
    }
  }, [authToken, authUser, authHeaders, onAuthChange, populateFormFromProfile]);

  const loadUsage = useCallback(async () => {
    if (!authToken) return;
    setLoadingUsage(true);
    try {
      const qs = new URLSearchParams();
      if (usageFrom) qs.set("from", usageFrom);
      if (usageTo) qs.set("to", usageTo);
      if (usagePeriod) qs.set("period", usagePeriod);
      if (usageAccount) qs.set("account", usageAccount);
      const res = await fetch(`/api/v1/usage?${qs.toString()}`, {
        headers: authHeaders(),
      });
      if (res.ok) {
        setUsage(await res.json());
      }
    } finally {
      setLoadingUsage(false);
    }
  }, [authToken, authHeaders, usageFrom, usageTo, usagePeriod, usageAccount]);

  useEffect(() => {
    loadAuthBootstrap();
  }, [loadAuthBootstrap]);

  useEffect(() => {
    if (authToken && authUser) {
      loadAuthenticatedData();
      loadUsage();
    }
  }, [authToken, authUser, loadAuthenticatedData, loadUsage]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const endpoint = authStatus?.needsFirstRunSetup
        ? "/api/v1/auth/setup"
        : "/api/v1/auth/login";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: authEmail.trim(),
          password: authPassword,
          displayName: authDisplayName.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(data?.error || "Xác thực thất bại.");
        return;
      }
      setAuthPassword("");
      onAuthChange(data.token, data.user);
      setNotice({
        type: "success",
        text: authStatus?.needsFirstRunSetup
          ? "Đã tạo tài khoản Quản trị viên lần đầu thành công."
          : `Đăng nhập thành công với vai trò ${
              data.user?.role === "admin" ? "Quản trị viên" : "Giáo viên"
            }.`,
      });
      await loadAuthBootstrap();
    } catch {
      setAuthError("Không thể kết nối tới máy chủ xác thực.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    if (authToken) {
      await fetch("/api/v1/auth/logout", {
        method: "POST",
        headers: authHeaders(),
      }).catch(() => undefined);
    }
    onAuthChange(null, null);
    setProfiles([]);
    setUsage(null);
    setTestResult(null);
    setUsersList([]);
    setNotice(null);
  };

  const handleProviderChange = (next: ProviderKind) => {
    setFormProvider(next);
    const defs = PROVIDER_DEFAULTS[next];
    setFormServerUrl(defs.serverUrl);
    setFormApiEndpoint(defs.apiEndpoint);
    setFormModel(defs.model);
    setAvailableModels([]);
  };

  const handleSaveProfile = async () => {
    setNotice(null);
    setBusyAction("save");
    try {
      const payload = {
        name: formName.trim() || PROVIDER_DEFAULTS[formProvider].label,
        provider: formProvider,
        role: formRole,
        serverUrl: formServerUrl.trim(),
        port: formPort.trim() ? Number(formPort) : null,
        apiEndpoint: formApiEndpoint.trim(),
        apiKey: formApiKey.trim() || undefined,
        model: formModel.trim() || PROVIDER_DEFAULTS[formProvider].model,
        timeoutMs: Number(formTimeoutMs) || 60000,
      };

      const isEdit = Boolean(editingProfileId);
      const url = isEdit
        ? `/api/v1/config/profiles/${editingProfileId}`
        : "/api/v1/config/profiles";
      const method = isEdit ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: data?.error || "Không thể lưu cấu hình." });
        return;
      }

      // Sync global settings (timeout, maxUploadMb, explicit allowFallback)
      const setRes = await fetch("/api/v1/config/settings", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          timeoutMs: Number(formTimeoutMs) || 60000,
          maxUploadMb: Number(formMaxUploadMb) || 25,
          allowFallback: formAllowFallback,
        }),
      });
      if (setRes.ok) {
        const sData = await setRes.json();
        setSettings(sData.settings);
      }

      setFormApiKey(""); // Immediately clear raw key from UI memory
      setProfiles(data.profiles ?? []);
      if (data.profile?.id) setEditingProfileId(data.profile.id);
      setNotice({
        type: "success",
        text: "Đã lưu cấu hình máy chủ và mã hóa API Key tại Backend (không lưu trên trình duyệt).",
      });
      await loadAuthenticatedData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setNotice(null);
    try {
      const qs = editingProfileId ? `?profileId=${encodeURIComponent(editingProfileId)}` : "";
      const res = await fetch(`/api/v1/models${qs}`, {
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data?.error || "Không thể tải danh sách mô hình từ nhà cung cấp.",
        });
        return;
      }
      const models = (data.models ?? []) as ModelInfo[];
      setAvailableModels(models);
      setNotice({
        type: "info",
        text: `Đã tải ${models.length} mô hình từ nhà cung cấp.`,
      });
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async (mode: "connection" | "api") => {
    setBusyAction(mode === "connection" ? "test_conn" : "test_api");
    setNotice(null);
    setTestResult(null);
    try {
      const res = await fetch("/api/v1/ai/test-connection", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          profileId: editingProfileId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data?.error || "Kiểm tra kết nối thất bại.",
        });
        return;
      }
      setTestResult(data.result);
      if (Array.isArray(data.profiles)) setProfiles(data.profiles);
      setNotice({
        type: data.result?.ok ? "success" : "error",
        text: data.result?.ok
          ? `${mode === "connection" ? "Kiểm tra kết nối" : "Kiểm tra API"} thành công (${data.result.latencyMs} ms).`
          : data.result?.error || "Kiểm tra thất bại.",
      });
      await loadAuthenticatedData();
      await loadUsage();
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivateProfile = async (profileId: string) => {
    setBusyAction("activate");
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/config/profiles/${profileId}/activate`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: data?.error || "Không thể kích hoạt cấu hình." });
        return;
      }
      setProfiles(data.profiles ?? []);
      setSettings(data.settings);
      setNotice({
        type: "success",
        text: `Đã chuyển máy chủ AI hoạt động sang "${data.profile?.name}".`,
      });
      await loadAuthenticatedData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteProfile = async (profileId: string) => {
    setBusyAction("delete");
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/config/profiles/${profileId}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: data?.error || "Không thể xóa cấu hình." });
        return;
      }
      setConfirmDeleteId(null);
      const list = (data.profiles ?? []) as ProviderProfilePublic[];
      setProfiles(list);
      if (data.settings) setSettings(data.settings);
      populateFormFromProfile(list[0] ?? null, data.settings);
      setNotice({
        type: "info",
        text: "Đã xóa cấu hình / khóa API khỏi Backend.",
      });
      await loadAuthenticatedData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction("disconnect");
    setNotice(null);
    try {
      const res = await fetch("/api/v1/config/disconnect", {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setProfiles(data.profiles ?? []);
        setSettings(data.settings);
        setNotice({
          type: "info",
          text: "Đã ngắt kết nối máy chủ AI. Ứng dụng sẽ tạm dừng gọi AI cho tới khi kích hoạt lại.",
        });
        await loadAuthenticatedData();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadBackup = async () => {
    setBusyAction("backup");
    try {
      const res = await fetch("/api/v1/config/backup", {
        headers: authHeaders(),
      });
      if (!res.ok) {
        setNotice({ type: "error", text: "Không thể tải bản sao lưu cấu hình." });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "giao_an_update_ai_config_backup.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice({
        type: "success",
        text: "Đã tải bản sao lưu cấu hình (KHÔNG chứa API Key thô).",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setBusyAction("create_user");
    try {
      const res = await fetch("/api/v1/auth/users", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          email: newUserEmail.trim(),
          displayName: newUserName.trim(),
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: data?.error || "Không thể tạo tài khoản." });
        return;
      }
      setNewUserEmail("");
      setNewUserName("");
      setNewUserPassword("");
      setNotice({
        type: "success",
        text: `Đã tạo tài khoản ${data.user?.email} (${
          data.user?.role === "admin" ? "Quản trị" : "Giáo viên"
        }).`,
      });
      const uRes = await fetch("/api/v1/auth/users", { headers: authHeaders() });
      if (uRes.ok) {
        const uData = await uRes.json();
        setUsersList(uData.users ?? []);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const activeSummary = configStatus?.activeProvider ?? null;

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F4C5C] mb-1">
            Cài đặt hệ thống
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            CÀI ĐẶT HỆ THỐNG → KẾT NỐI MÁY CHỦ VÀ API
          </h1>
          <p className="text-sm text-slate-600 mt-2 max-w-3xl">
            Quản lý kết nối Backend riêng, đa nhà cung cấp AI (Google Gemini, OpenAI,
            tương thích OpenAI, Ollama, máy chủ tự triển khai), bảo mật API Key tại
            máy chủ và theo dõi mức sử dụng token.
          </p>
        </div>

        {authUser && (
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-sm font-semibold text-slate-900">
                {authUser.displayName}
              </div>
              <div className="text-xs text-slate-500">
                {authUser.email} ·{" "}
                {authUser.role === "admin" ? "Quản trị viên" : "Giáo viên"}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Đăng xuất
            </button>
          </div>
        )}
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-4 ${
            notice.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : notice.type === "error"
                ? "bg-red-50 border-red-200 text-red-900"
                : "bg-slate-50 border-slate-200 text-slate-800"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-medium underline shrink-0 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* UNAUTHENTICATED GATE */}
      {!authUser && (
        <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-[#0F4C5C]/10 flex items-center justify-center text-[#0F4C5C]">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {authStatus?.needsFirstRunSetup
                  ? "Thiết lập tài khoản Quản trị lần đầu"
                  : "Đăng nhập phân hệ Quản trị & API"}
              </h2>
              <p className="text-xs text-slate-500">
                Token xác thực chỉ lưu tạm trong bộ nhớ phiên, không lưu vào
                LocalStorage.
              </p>
            </div>
          </div>

          {authStatus?.needsFirstRunSetup && (
            <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Hệ thống chưa cấu hình biến môi trường <code>ADMIN_PASSCODE</code>. Hãy
              tạo tài khoản quản trị viên đầu tiên (mật khẩu tối thiểu 8 ký tự) để bảo
              vệ cấu hình API cá nhân.
            </div>
          )}

          {authError && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            {authStatus?.needsFirstRunSetup && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Tên hiển thị
                </label>
                <input
                  type="text"
                  value={authDisplayName}
                  onChange={(e) => setAuthDisplayName(e.target.value)}
                  placeholder="Quản trị viên nhà trường"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Email đăng nhập
              </label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="admin@truonghoc.edu.vn"
                autoComplete="username"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Mật khẩu
              </label>
              <input
                type="password"
                required
                minLength={authStatus?.needsFirstRunSetup ? 8 : 1}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={
                  authStatus?.needsFirstRunSetup ? "new-password" : "current-password"
                }
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
              />
            </div>

            <button
              type="submit"
              disabled={authLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {authLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              {authStatus?.needsFirstRunSetup
                ? "Tạo tài khoản Quản trị & Tiếp tục"
                : "Đăng nhập"}
            </button>
          </form>
        </div>
      )}

      {/* AUTHENTICATED VIEW */}
      {authUser && (
        <>
          {/* Connection Status Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500 mb-1">
                Trạng thái kết nối
              </div>
              <div className="text-lg font-bold text-slate-900">
                {configStatus?.disconnected
                  ? "Đã ngắt kết nối"
                  : activeSummary?.connectionState === "connected"
                    ? "Đã kết nối"
                    : activeSummary?.connectionState === "error"
                      ? "Lỗi kết nối"
                      : "Chưa kiểm tra"}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                {activeSummary?.lastLatencyMs
                  ? `Độ trễ gần nhất: ${activeSummary.lastLatencyMs} ms`
                  : "Chưa có phép đo độ trễ"}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500 mb-1">
                Nhà cung cấp AI đang dùng
              </div>
              <div className="text-lg font-bold text-slate-900 truncate">
                {activeSummary?.providerLabel || "Chưa thiết lập"}
              </div>
              <div className="text-xs text-slate-500 mt-1 truncate">
                {activeSummary?.name || "—"}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500 mb-1">
                Mô hình AI (Model)
              </div>
              <div className="text-lg font-bold font-mono text-slate-900 truncate">
                {activeSummary?.model || "—"}
              </div>
              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                Timeout: {settings.timeoutMs.toLocaleString("vi-VN")} ms · Tải lên ≤{" "}
                {settings.maxUploadMb} MB
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500 mb-1">
                API Key cá nhân (Ẩn bảo mật)
              </div>
              <div className="text-lg font-bold font-mono text-slate-900 truncate">
                {activeSummary?.hasApiKey
                  ? activeSummary.apiKeyMasked
                  : activeSummary?.provider === "ollama" ||
                      activeSummary?.provider === "custom"
                    ? "Không yêu cầu"
                    : "Chưa cấu hình"}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {activeSummary?.keySource === "env"
                  ? "Nguồn: Biến môi trường Backend"
                  : activeSummary?.keySource === "profile"
                    ? "Nguồn: Mã hóa AES-256-GCM tại Backend"
                    : "Hệ thống không tự dùng API giả lập"}
              </div>
            </div>
          </div>

          {/* Teacher Role Read-only Notice */}
          {authUser.role !== "admin" && (
            <div className="p-5 bg-white border border-slate-200 rounded-xl flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-sm text-slate-700">
                Bạn đang đăng nhập với quyền <strong>Giáo viên</strong>. Chỉ tài khoản{" "}
                <strong>Quản trị viên</strong> được phép xem danh sách cấu hình chi
                tiết, thay đổi máy chủ AI, hoặc nhập/xóa API Key cá nhân. Bên dưới là
                bảng thống kê lượt sử dụng của riêng tài khoản bạn.
              </div>
            </div>
          )}

          {/* ADMIN MANAGEMENT PANELS */}
          {authUser.role === "admin" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Multi-API Profiles */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-5">
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Server className="w-4 h-4 text-[#0F4C5C]" />
                      Danh sách cấu hình API
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        populateFormFromProfile(null, settings);
                        setTestResult(null);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0F4C5C] border border-[#0F4C5C]/30 rounded-lg hover:bg-[#0F4C5C]/5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm mới
                    </button>
                  </div>

                  <div className="space-y-3">
                    {profiles.map((p) => {
                      const stateMeta = CONNECTION_LABELS[p.connectionState];
                      const selected = editingProfileId === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`p-3.5 rounded-xl border transition-colors ${
                            selected
                              ? "border-[#0F4C5C] bg-[#0F4C5C]/[0.03]"
                              : "border-slate-200 bg-white"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {p.name}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5 truncate">
                                {p.providerLabel} · {ROLE_LABELS[p.role]}
                              </div>
                              <div className="text-xs font-mono text-slate-600 mt-1 truncate">
                                {p.model}
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-semibold shrink-0 ${stateMeta.className}`}
                            >
                              {p.isActive ? "Đang dùng" : stateMeta.text}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-100">
                            <span className="text-[11px] font-mono text-slate-500 truncate">
                              {p.hasApiKey ? p.apiKeyMasked : "Chưa có key"}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  populateFormFromProfile(p, settings);
                                  setTestResult(null);
                                }}
                                className="text-[11px] font-semibold text-slate-700 hover:text-[#0F4C5C] px-2 py-1 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                Sửa
                              </button>
                              {!p.isActive && (
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => handleActivateProfile(p.id)}
                                  className="text-[11px] font-semibold text-[#0F4C5C] hover:underline px-2 py-1 cursor-pointer"
                                >
                                  Kích hoạt
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-100 space-y-2.5">
                    <button
                      type="button"
                      onClick={handleDownloadBackup}
                      disabled={busyAction !== null}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Sao lưu cấu hình (không gồm API Key)
                    </button>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Hệ thống không tự động chuyển sang API dự phòng trừ khi quản
                      trị viên tích chọn cho phép ở khung cấu hình bên phải.
                    </p>
                  </div>
                </div>
              </div>

              {/* Right Column: Configuration Form & Diagnostics */}
              <div className="lg:col-span-8 space-y-6">
                <div className="bg-white border border-slate-200 rounded-2xl p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {editingProfileId
                          ? "Chỉnh sửa cấu hình máy chủ & API"
                          : "Tạo cấu hình máy chủ & API mới"}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        API Key chỉ gửi qua Backend, được mã hóa AES-256-GCM và không
                        bao giờ hiển thị lại đầy đủ.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Tên cấu hình
                      </label>
                      <input
                        type="text"
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        placeholder="Ví dụ: Gemini chính thức trường học"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Vai trò cấu hình
                      </label>
                      <select
                        value={formRole}
                        onChange={(e) => setFormRole(e.target.value as ProfileRole)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      >
                        <option value="primary">Chính (Primary)</option>
                        <option value="backup">Dự phòng (Backup)</option>
                        <option value="testing">Thử nghiệm (Testing)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Tên nhà cung cấp AI
                      </label>
                      <select
                        value={formProvider}
                        onChange={(e) =>
                          handleProviderChange(e.target.value as ProviderKind)
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      >
                        <option value="gemini">1. Google Gemini API</option>
                        <option value="openai">2. OpenAI API</option>
                        <option value="openai_compatible">
                          3. Máy chủ AI tương thích OpenAI
                        </option>
                        <option value="ollama">4. Máy chủ AI Ollama</option>
                        <option value="custom">
                          5. Máy chủ AI riêng tự triển khai
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Tên mô hình AI (Model)
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          list="available-models-list"
                          value={formModel}
                          onChange={(e) => setFormModel(e.target.value)}
                          placeholder="gemini-helium / gpt-4o-mini / qwen2.5:14b"
                          className="flex-1 min-w-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                        />
                        <datalist id="available-models-list">
                          {availableModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ))}
                        </datalist>
                        <button
                          type="button"
                          onClick={handleFetchModels}
                          disabled={loadingModels}
                          title="Tải danh sách model từ máy chủ AI"
                          className="px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0 disabled:opacity-60"
                        >
                          {loadingModels ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            "Tải model"
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Địa chỉ máy chủ Backend / AI (Server URL)
                      </label>
                      <input
                        type="url"
                        value={formServerUrl}
                        onChange={(e) => setFormServerUrl(e.target.value)}
                        placeholder="https://api.openai.com"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-1">
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Cổng (Port)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={65535}
                          value={formPort}
                          onChange={(e) => setFormPort(e.target.value)}
                          placeholder="Tự động"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          API Endpoint
                        </label>
                        <input
                          type="text"
                          value={formApiEndpoint}
                          onChange={(e) => setFormApiEndpoint(e.target.value)}
                          placeholder="/v1/chat/completions"
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                        />
                      </div>
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        API Key cá nhân{" "}
                        {editingProfileId &&
                          profiles.find((p) => p.id === editingProfileId)?.hasApiKey && (
                            <span className="font-mono font-normal text-slate-500">
                              (Hiện tại:{" "}
                              {
                                profiles.find((p) => p.id === editingProfileId)
                                  ?.apiKeyMasked
                              }{" "}
                              — để trống nếu giữ nguyên)
                            </span>
                          )}
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={formApiKey}
                        onChange={(e) => setFormApiKey(e.target.value)}
                        placeholder={
                          formProvider === "ollama"
                            ? "Không bắt buộc với Ollama nội bộ"
                            : "Nhập khóa mới (chỉ lưu trữ an toàn trên Backend)"
                        }
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Thời gian chờ phản hồi (Timeout, ms)
                      </label>
                      <input
                        type="number"
                        min={5000}
                        max={300000}
                        step={1000}
                        value={formTimeoutMs}
                        onChange={(e) => setFormTimeoutMs(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Giới hạn dung lượng tài liệu tải lên (MB)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={formMaxUploadMb}
                        onChange={(e) => setFormMaxUploadMb(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/25 focus:border-[#0F4C5C]"
                      />
                    </div>

                    <div className="md:col-span-2 pt-1">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={formAllowFallback}
                          onChange={(e) => setFormAllowFallback(e.target.checked)}
                          className="mt-0.5 w-4 h-4 accent-[#0F4C5C]"
                        />
                        <span className="text-xs text-slate-700 leading-relaxed">
                          Cho phép tự động chuyển sang cấu hình vai trò{" "}
                          <strong>Dự phòng (Backup)</strong> khi API chính gặp lỗi (mặc
                          định tắt để đảm bảo kiểm soát chi phí và nguồn xử lý).
                        </span>
                      </label>
                    </div>
                  </div>

                  {/* Required Action Buttons */}
                  <div className="mt-6 pt-5 border-t border-slate-200 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleSaveProfile}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F4C5C] hover:bg-[#0B3945] rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      {busyAction === "save" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      LƯU CẤU HÌNH
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTestConnection("connection")}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      {busyAction === "test_conn" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-[#0F4C5C]" />
                      )}
                      KIỂM TRA KẾT NỐI
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTestConnection("api")}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      {busyAction === "test_api" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                      )}
                      KIỂM TRA API
                    </button>

                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      <PowerOff className="w-3.5 h-3.5" />
                      NGẮT KẾT NỐI
                    </button>

                    {editingProfileId && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(editingProfileId)}
                        disabled={busyAction !== null}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer disabled:opacity-60"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        XÓA CẤU HÌNH
                      </button>
                    )}
                  </div>

                  {/* Inline Delete Confirmation (no window.confirm) */}
                  {confirmDeleteId && (
                    <div className="mt-4 p-3.5 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
                      <span>
                        Xác nhận xóa cấu hình API này và hủy khóa API đã lưu trên
                        Backend?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProfile(confirmDeleteId)}
                          className="px-3 py-1.5 rounded-lg bg-red-700 text-white font-semibold cursor-pointer"
                        >
                          Xác nhận xóa
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 6-Step Connection Diagnostic Result */}
                {testResult && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          Kết quả chẩn đoán kết nối 6 bước (Thực tế)
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {testResult.provider} · {testResult.model} ·{" "}
                          {testResult.latencyMs} ms
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-semibold">
                        <span
                          className={
                            testResult.serverConnected
                              ? "text-emerald-700"
                              : "text-red-700"
                          }
                        >
                          Máy chủ: {testResult.serverConnected ? "Đạt" : "Lỗi"}
                        </span>
                        <span
                          className={
                            testResult.apiAuthenticated
                              ? "text-emerald-700"
                              : "text-red-700"
                          }
                        >
                          Xác thực: {testResult.apiAuthenticated ? "Đạt" : "Lỗi"}
                        </span>
                        <span
                          className={
                            testResult.modelReady ? "text-emerald-700" : "text-red-700"
                          }
                        >
                          Mô hình: {testResult.modelReady ? "Sẵn sàng" : "Lỗi"}
                        </span>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {testResult.steps.map((s) => (
                        <div
                          key={s.step}
                          className="px-4 py-3 flex items-start justify-between gap-3 text-xs bg-white"
                        >
                          <div className="flex items-start gap-2.5">
                            {s.status === "passed" ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : s.status === "failed" ? (
                              <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                            ) : (
                              <span className="w-4 h-4 rounded-full border border-slate-300 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <div className="font-semibold text-slate-900">
                                Bước {s.step}: {s.title}
                              </div>
                              <div className="text-slate-600 mt-0.5">{s.detail}</div>
                            </div>
                          </div>
                          <span
                            className={`font-semibold shrink-0 ${
                              s.status === "passed"
                                ? "text-emerald-700"
                                : s.status === "failed"
                                  ? "text-red-700"
                                  : "text-slate-400"
                            }`}
                          >
                            {s.status === "passed"
                              ? "Đạt"
                              : s.status === "failed"
                                ? "Thất bại"
                                : "Bỏ qua"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* User / RBAC Account Management */}
                <div className="bg-white border border-slate-200 rounded-2xl p-6">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-4">
                    <UserPlus className="w-4 h-4 text-[#0F4C5C]" />
                    Phân quyền tài khoản truy cập (RBAC)
                  </h3>
                  <form
                    onSubmit={handleCreateUser}
                    className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4"
                  >
                    <input
                      type="email"
                      required
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      placeholder="giaovien@truong.edu.vn"
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      required
                      value={newUserName}
                      onChange={(e) => setNewUserName(e.target.value)}
                      placeholder="Họ tên giáo viên"
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      placeholder="Mật khẩu (≥ 8 ký tự)"
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <div className="flex gap-2">
                      <select
                        value={newUserRole}
                        onChange={(e) =>
                          setNewUserRole(e.target.value as "teacher" | "admin")
                        }
                        className="flex-1 min-w-0 px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="teacher">Giáo viên</option>
                        <option value="admin">Quản trị</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busyAction !== null}
                        className="px-3 py-2 text-xs font-bold text-white bg-[#0F4C5C] rounded-lg cursor-pointer shrink-0"
                      >
                        Thêm
                      </button>
                    </div>
                  </form>

                  {usersList.length > 0 && (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2.5">Họ tên</th>
                            <th className="px-3 py-2.5">Email</th>
                            <th className="px-3 py-2.5">Vai trò</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {usersList.map((u) => (
                            <tr key={u.id}>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {u.displayName}
                              </td>
                              <td className="px-3 py-2 font-mono text-slate-600">
                                {u.email}
                              </td>
                              <td className="px-3 py-2 text-slate-700">
                                {u.role === "admin" ? "Quản trị viên" : "Giáo viên"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* USAGE & COST TRACKING TABLE (Admin sees all; Teacher sees own) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Theo dõi chi phí & lưu lượng sử dụng API
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chỉ hiển thị chi phí ước tính khi nhà cung cấp trả về bảng giá xác
                  thực (không tự đoán giá).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={usageFrom}
                  onChange={(e) => setUsageFrom(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <span className="text-xs text-slate-400">→</span>
                <input
                  type="date"
                  value={usageTo}
                  onChange={(e) => setUsageTo(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                <select
                  value={usagePeriod}
                  onChange={(e) =>
                    setUsagePeriod(e.target.value as "day" | "month")
                  }
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="day">Theo ngày</option>
                  <option value="month">Theo tháng</option>
                </select>
                {authUser.role === "admin" && (
                  <select
                    value={usageAccount}
                    onChange={(e) => setUsageAccount(e.target.value)}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Tất cả tài khoản</option>
                    {(usage?.accounts ?? []).map((acc) => (
                      <option key={acc} value={acc}>
                        {acc}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={loadUsage}
                  disabled={loadingUsage}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loadingUsage ? "animate-spin" : ""}`}
                  />
                  Làm mới
                </button>
              </div>
            </div>

            {usage && (
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Lượt gọi API</div>
                  <div className="text-lg font-bold tabular-nums text-slate-900">
                    {usage.totalCalls.toLocaleString("vi-VN")}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Tài liệu xử lý</div>
                  <div className="text-lg font-bold tabular-nums text-slate-900">
                    {usage.documentsProcessed.toLocaleString("vi-VN")}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Lượt phân tích</div>
                  <div className="text-lg font-bold tabular-nums text-slate-900">
                    {usage.analysisCount.toLocaleString("vi-VN")}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Input token</div>
                  <div className="text-lg font-bold tabular-nums text-slate-900">
                    {usage.inputTokens.toLocaleString("vi-VN")}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Output token</div>
                  <div className="text-lg font-bold tabular-nums text-slate-900">
                    {usage.outputTokens.toLocaleString("vi-VN")}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Độ trễ TB</div>
                  <div className="text-lg font-bold tabular-nums text-slate-900">
                    {usage.avgLatencyMs} ms
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                  <div className="text-[11px] text-slate-500">Chi phí ước tính</div>
                  <div className="text-sm font-bold tabular-nums text-slate-900 mt-1">
                    {usage.estimatedCostUsd !== null
                      ? `$${usage.estimatedCostUsd.toFixed(6)}`
                      : "Chưa có bảng giá"}
                  </div>
                </div>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Thời điểm</th>
                    <th className="px-3 py-2.5">Tài khoản</th>
                    <th className="px-3 py-2.5">Tác vụ</th>
                    <th className="px-3 py-2.5">Nhà cung cấp / Model</th>
                    <th className="px-3 py-2.5 text-right">Tổng token</th>
                    <th className="px-3 py-2.5 text-right">Độ trễ</th>
                    <th className="px-3 py-2.5">Kết quả</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(usage?.logs ?? []).length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-3 py-6 text-center text-slate-500"
                      >
                        Chưa có lịch sử gọi API trong bộ lọc đã chọn.
                      </td>
                    </tr>
                  ) : (
                    (usage?.logs ?? []).map((log) => (
                      <tr key={log.id}>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">
                          {new Date(log.timestamp).toLocaleString("vi-VN")}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {log.accountEmail}
                        </td>
                        <td className="px-3 py-2 text-slate-800">
                          {ACTION_LABELS[log.action] || log.action}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {log.provider} / {log.model}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                          {log.totalTokens !== null
                            ? log.totalTokens.toLocaleString("vi-VN")
                            : "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                          {log.latencyMs} ms
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`font-semibold ${
                              log.success ? "text-emerald-700" : "text-red-700"
                            }`}
                          >
                            {log.success ? "Thành công" : "Lỗi"}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
