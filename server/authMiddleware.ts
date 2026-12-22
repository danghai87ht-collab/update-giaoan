import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

export type UserRole = "admin" | "teacher";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

interface StoredUser extends AuthUser {
  passwordHash: string; // format: salt:hexHash (scrypt)
}

interface TokenSession {
  token: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const usersByEmail = new Map<string, StoredUser>();
const tokenSessions = new Map<string, TokenSession>();
let claimedAdminFallback = false;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function isEnvAdminConfigured(): boolean {
  return Boolean((process.env.ADMIN_PASSCODE ?? "").trim());
}

export function getAuthBootstrapStatus(): {
  adminConfigured: boolean;
  needsFirstRunSetup: boolean;
  configuredViaEnv: boolean;
  userCount: number;
} {
  const viaEnv = isEnvAdminConfigured();
  const hasAdmin =
    viaEnv ||
    claimedAdminFallback ||
    Array.from(usersByEmail.values()).some((u) => u.role === "admin");
  return {
    adminConfigured: hasAdmin,
    needsFirstRunSetup: !hasAdmin,
    configuredViaEnv: viaEnv,
    userCount: usersByEmail.size + (viaEnv && !hasAdmin ? 1 : 0),
  };
}

/**
 * First-run admin setup/claim when ADMIN_PASSCODE env var is unset.
 * Locks itself permanently once claimed or whenever ADMIN_PASSCODE is configured.
 */
export function claimFirstRunAdmin(
  emailInput: string,
  password: string,
  displayName?: string
): { ok: boolean; user?: AuthUser; token?: string; error?: string } {
  if (isEnvAdminConfigured()) {
    return {
      ok: false,
      error: "Mật khẩu quản trị đã được cấu hình qua biến môi trường ADMIN_PASSCODE.",
    };
  }
  if (
    claimedAdminFallback ||
    Array.from(usersByEmail.values()).some((u) => u.role === "admin")
  ) {
    return {
      ok: false,
      error: "Tài khoản quản trị đã được thiết lập trước đó. Vui lòng đăng nhập.",
    };
  }

  const email = (emailInput || "admin@giaoan.local").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Email quản trị không hợp lệ." };
  }
  if (!password || password.length < 8) {
    return { ok: false, error: "Mật khẩu quản trị phải có tối thiểu 8 ký tự." };
  }

  const user: StoredUser = {
    id: crypto.randomUUID(),
    email,
    displayName: (displayName || "Quản trị viên").trim(),
    role: "admin",
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };

  usersByEmail.set(email, user);
  claimedAdminFallback = true;
  const token = issueToken(user.id);
  return { ok: true, user: stripHash(user), token };
}

export function createUserAccount(
  emailInput: string,
  password: string,
  displayName: string,
  role: UserRole = "teacher"
): { ok: boolean; user?: AuthUser; error?: string } {
  const email = (emailInput || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Email không hợp lệ." };
  }
  if (!password || password.length < 8) {
    return { ok: false, error: "Mật khẩu phải có tối thiểu 8 ký tự." };
  }
  if (usersByEmail.has(email)) {
    return { ok: false, error: "Email này đã tồn tại trên hệ thống." };
  }
  const user: StoredUser = {
    id: crypto.randomUUID(),
    email,
    displayName: (displayName || email.split("@")[0]).trim(),
    role,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  usersByEmail.set(email, user);
  return { ok: true, user: stripHash(user) };
}

export function listPublicUsers(): AuthUser[] {
  const list = Array.from(usersByEmail.values()).map(stripHash);
  if (isEnvAdminConfigured()) {
    const envEmail = (process.env.ADMIN_EMAIL || "admin@giaoan.local")
      .trim()
      .toLowerCase();
    if (!list.some((u) => u.email === envEmail)) {
      list.unshift({
        id: "env-admin",
        email: envEmail,
        displayName: "Quản trị viên (ENV)",
        role: "admin",
        createdAt: new Date().toISOString(),
      });
    }
  }
  return list;
}

export function authenticateUser(
  emailInput: string,
  password: string
): { ok: boolean; user?: AuthUser; token?: string; error?: string } {
  const email = (emailInput || "").trim().toLowerCase();
  const envPass = (process.env.ADMIN_PASSCODE ?? "").trim();
  const envEmail = (process.env.ADMIN_EMAIL || "admin@giaoan.local")
    .trim()
    .toLowerCase();

  // Configured env ADMIN_PASSCODE always overrides any fallback admin claim
  if (envPass && (email === envEmail || !email)) {
    const providedBuf = Buffer.from(password || "");
    const envBuf = Buffer.from(envPass);
    if (providedBuf.length === envBuf.length && crypto.timingSafeEqual(providedBuf, envBuf)) {
      const adminUser: AuthUser = {
        id: "env-admin",
        email: envEmail,
        displayName: "Quản trị viên",
        role: "admin",
        createdAt: new Date().toISOString(),
      };
      const token = issueToken(adminUser.id);
      return { ok: true, user: adminUser, token };
    }
  }

  const stored = usersByEmail.get(email);
  if (!stored || !verifyPassword(password || "", stored.passwordHash)) {
    return { ok: false, error: "Email hoặc mật khẩu không chính xác." };
  }

  const token = issueToken(stored.id);
  return { ok: true, user: stripHash(stored), token };
}

function issueToken(userId: string): string {
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  tokenSessions.set(token, {
    token,
    userId,
    createdAt: now,
    expiresAt: now + TOKEN_TTL_MS,
  });
  return token;
}

export function revokeToken(token: string) {
  tokenSessions.delete(token);
}

export function resolveUserFromToken(token: string): AuthUser | null {
  const session = tokenSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    tokenSessions.delete(token);
    return null;
  }
  if (session.userId === "env-admin") {
    return {
      id: "env-admin",
      email: (process.env.ADMIN_EMAIL || "admin@giaoan.local").trim().toLowerCase(),
      displayName: "Quản trị viên",
      role: "admin",
      createdAt: new Date().toISOString(),
    };
  }
  for (const u of usersByEmail.values()) {
    if (u.id === session.userId) return stripHash(u);
  }
  return null;
}

function stripHash(u: StoredUser): AuthUser {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt,
  };
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.toLowerCase().startsWith("bearer ")) return null;
  const tok = auth.slice(7).trim();
  return tok || null;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: "Yêu cầu đăng nhập. Vui lòng đăng nhập tại mục Cài đặt hệ thống.",
    });
    return;
  }
  const user = resolveUserFromToken(token);
  if (!user) {
    res.status(401).json({
      error: "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.",
    });
    return;
  }
  req.authUser = user;
  next();
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  requireAuth(req, res, () => {
    if (req.authUser?.role !== "admin") {
      res.status(403).json({
        error: "Chỉ tài khoản Quản trị viên (Admin) mới có quyền cấu hình máy chủ và API.",
      });
      return;
    }
    next();
  });
}

/**
 * Optionally attach authenticated user if Bearer token is present (for legacy session usage tracking).
 */
export function attachOptionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
) {
  const token = extractBearerToken(req);
  if (token) {
    const user = resolveUserFromToken(token);
    if (user) req.authUser = user;
  }
  next();
}
