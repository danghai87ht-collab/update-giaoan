import crypto from "crypto";
import path from "path";
import express from "express";
import multer from "multer";
import type {
  AnalysisProgressEvent,
  AnalysisSessionSnapshot,
  ComparisonItem,
  DecisionState,
  DocumentCategory,
  ExtractedFact,
  VerificationSummary,
} from "../src/types.ts";
import { getGeminiConfigStatus } from "./config.ts";
import { ingestUploadedFile, type StoredDocument } from "./documentReader.ts";
import {
  rewriteUnverifiedItemWithSgk,
  runFullDocumentAnalysis,
  runThreePassVerification,
} from "./analyzer.ts";
import {
  exportComparisonReportDocx,
  exportLessonDocx,
  exportUnverifiedDocx,
  exportUnverifiedXlsx,
} from "./exportEngine.ts";
import {
  buildSampleOldLessonDocx,
  buildSampleReferenceDocx,
} from "./sampleDocs.ts";

interface SessionState {
  sessionId: string;
  lessons: StoredDocument[];
  references: StoredDocument[];
  extractedFacts: ExtractedFact[];
  comparisons: ComparisonItem[];
  verification: VerificationSummary | null;
  warnings: string[];
  completedAt: string | null;
  lastTouchedAt: number;
}

const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours ephemeral RAM storage
const sessions = new Map<string, SessionState>();

const ALLOWED_EXTENSIONS = new Set([
  ".docx",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".tif",
  ".tiff",
  ".txt",
]);

const ALLOWED_MIME_PREFIXES = ["image/", "text/plain"];
const ALLOWED_EXACT_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

function cleanupExpiredSessions(): void {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, session] of sessions.entries()) {
    if (session.lastTouchedAt < cutoff) {
      sessions.delete(id);
    }
  }
}

if (process.env.VERCEL !== "1") {
  setInterval(cleanupExpiredSessions, 10 * 60 * 1000).unref();
}

function createSession(): SessionState {
  const session: SessionState = {
    sessionId: crypto.randomUUID(),
    lessons: [],
    references: [],
    extractedFacts: [],
    comparisons: [],
    verification: null,
    warnings: [],
    completedAt: null,
    lastTouchedAt: Date.now(),
  };
  sessions.set(session.sessionId, session);
  return session;
}

function getSession(sessionId: string): SessionState | null {
  const s = sessions.get(sessionId);
  if (!s) return null;
  s.lastTouchedAt = Date.now();
  return s;
}

function toSnapshot(session: SessionState): AnalysisSessionSnapshot {
  return {
    sessionId: session.sessionId,
    lessons: [...session.lessons]
      .sort((a, b) => a.meta.orderIndex - b.meta.orderIndex)
      .map((d) => d.meta),
    references: [...session.references]
      .sort((a, b) => a.meta.orderIndex - b.meta.orderIndex)
      .map((d) => d.meta),
    extractedFacts: session.extractedFacts,
    comparisons: session.comparisons,
    verification: session.verification,
    warnings: session.warnings,
    completedAt: session.completedAt,
  };
}

function decodeOriginalFilename(raw: string): string {
  try {
    return Buffer.from(raw, "latin1").toString("utf8");
  } catch {
    return raw;
  }
}

function buildContentDisposition(filename: string): string {
  const asciiFallback = filename
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9._-]+/g, "_");
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB per file
    files: 20,
  },
});

export function createApiApp(): express.Express {
  const app = express();

  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.use(express.json({ limit: "2mb" }));

  // --- Safe server-side health & API key configuration status (never returns raw key) ---
  app.get("/api/health", (_req, res) => {
    const config = getGeminiConfigStatus();
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      runtime: config.runtime,
      geminiConfigured: config.configured,
    });
  });

  app.get("/api/config/status", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getGeminiConfigStatus());
  });

  // --- Ephemeral session routes ---
  app.post("/api/session", (_req, res) => {
    cleanupExpiredSessions();
    const session = createSession();
    res.json(toSnapshot(session));
  });

  app.get("/api/session/:id", (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại hoặc đã hết hạn." });
      return;
    }
    res.json(toSnapshot(session));
  });

  app.delete("/api/session/:id", (req, res) => {
    sessions.delete(req.params.id);
    res.json({ ok: true });
  });

  // --- Upload documents ---
  app.post("/api/session/:id/upload", (req, res) => {
    upload.array("files", 20)(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const msg =
          uploadErr instanceof multer.MulterError
            ? uploadErr.code === "LIMIT_FILE_SIZE"
              ? "Tệp vượt quá giới hạn dung lượng 25MB/tệp."
              : uploadErr.code === "LIMIT_FILE_COUNT"
                ? "Tối đa 20 tệp mỗi lần tải lên."
                : `Lỗi tải tệp: ${uploadErr.message}`
            : uploadErr instanceof Error
              ? uploadErr.message
              : "Lỗi tải tệp lên máy chủ.";
        res.status(400).json({ error: msg });
        return;
      }

      const session = getSession(req.params.id);
      if (!session) {
        res.status(404).json({ error: "Phiên làm việc không tồn tại hoặc đã hết hạn." });
        return;
      }

      const category = String(req.body?.category ?? "") as DocumentCategory;
      if (!["lesson", "textbook", "admin"].includes(category)) {
        res.status(400).json({ error: "Loại tài liệu không hợp lệ (lesson/textbook/admin)." });
        return;
      }

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: "Chưa có tệp nào được gửi lên." });
        return;
      }

      const uploadErrors: string[] = [];

      for (const file of files) {
        const decodedName = decodeOriginalFilename(file.originalname || "tai_lieu");
        const ext = path.extname(decodedName).toLowerCase();
        const mime = (file.mimetype || "").toLowerCase();
        const isAllowedMime =
          ALLOWED_EXACT_MIMES.has(mime) ||
          ALLOWED_MIME_PREFIXES.some((p) => mime.startsWith(p));
        if ((ext && !ALLOWED_EXTENSIONS.has(ext)) || (!ext && !isAllowedMime)) {
          uploadErrors.push(
            `Không hỗ trợ định dạng tệp "${decodedName}". Chỉ chấp nhận DOCX, PDF, ảnh hoặc TXT.`
          );
          continue;
        }

        const list = category === "lesson" ? session.lessons : session.references;
        const orderIndex = list.length;
        try {
          const doc = await ingestUploadedFile(
            crypto.randomUUID(),
            decodedName,
            file.mimetype || "application/octet-stream",
            file.buffer,
            category,
            orderIndex
          );
          list.push(doc);
        } catch (err) {
          uploadErrors.push(
            err instanceof Error ? err.message : `Lỗi đọc tệp "${decodedName}".`
          );
        }
      }

      session.verification = null;
      res.json({
        ...toSnapshot(session),
        uploadErrors,
      });
    });
  });

  app.delete("/api/session/:id/documents/:docId", (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const docId = req.params.docId;
    session.lessons = session.lessons
      .filter((d) => d.meta.id !== docId)
      .map((d, idx) => ({ ...d, meta: { ...d.meta, orderIndex: idx } }));
    session.references = session.references
      .filter((d) => d.meta.id !== docId)
      .map((d, idx) => ({ ...d, meta: { ...d.meta, orderIndex: idx } }));

    session.comparisons = session.comparisons.filter((c) => c.lessonId !== docId);
    session.verification = null;

    res.json(toSnapshot(session));
  });

  app.post("/api/session/:id/lessons/reorder", (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const orderIds = Array.isArray(req.body?.orderIds) ? req.body.orderIds : [];
    const map = new Map(session.lessons.map((l) => [l.meta.id, l]));
    const reordered: StoredDocument[] = [];

    for (const id of orderIds) {
      const found = map.get(String(id));
      if (found) {
        reordered.push(found);
        map.delete(String(id));
      }
    }
    for (const remaining of map.values()) {
      reordered.push(remaining);
    }

    session.lessons = reordered.map((d, idx) => ({
      ...d,
      meta: { ...d.meta, orderIndex: idx },
    }));

    res.json(toSnapshot(session));
  });

  // --- Sample DOCX kit for quick testing ---
  app.post("/api/session/:id/load-sample", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    try {
      const [oldBuf, refBuf] = await Promise.all([
        buildSampleOldLessonDocx(),
        buildSampleReferenceDocx(),
      ]);

      const oldDoc = await ingestUploadedFile(
        crypto.randomUUID(),
        "Giao_an_Dia_li_12_Mau_cu.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        oldBuf,
        "lesson",
        0
      );
      const refDoc = await ingestUploadedFile(
        crypto.randomUUID(),
        "Tai_lieu_cap_nhat_SGK_Dia_gioi_Mau.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        refBuf,
        "admin",
        0
      );

      session.lessons = [oldDoc];
      session.references = [refDoc];
      session.extractedFacts = [];
      session.comparisons = [];
      session.verification = null;
      session.warnings = [];
      session.completedAt = null;

      res.json(toSnapshot(session));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể tạo bộ tệp DOCX mẫu.",
      });
    }
  });

  // --- Real 6-step Gemini analysis via SSE ---
  app.post("/api/session/:id/analyze", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại hoặc đã hết hạn." });
      return;
    }

    if (session.lessons.length === 0 || session.references.length === 0) {
      res.status(400).json({
        error: "Vui lòng tải lên ít nhất 1 giáo án cũ và 1 sách giáo khoa mới hoặc tài liệu địa giới.",
      });
      return;
    }

    const keyStatus = getGeminiConfigStatus();
    if (!keyStatus.configured) {
      res.status(503).json({
        error: keyStatus.message,
        code: "GEMINI_API_KEY_MISSING",
      });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let clientClosed = false;
    req.on("close", () => {
      clientClosed = true;
    });

    const sendEvent = (event: AnalysisProgressEvent) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      const result = await runFullDocumentAnalysis(
        session.sessionId,
        session.lessons,
        session.references,
        sendEvent
      );

      session.extractedFacts = result.extractedFacts;
      session.comparisons = result.comparisons;
      session.verification = result.verification;
      session.warnings = result.warnings;
      session.completedAt = new Date().toISOString();
      session.lastTouchedAt = Date.now();

      sendEvent({
        type: "complete",
        step: 6,
        totalSteps: 6,
        stageLabel: "Hoàn tất đối chiếu & kiểm tra 3 lượt",
        detail: "Đã hoàn thành nghiên cứu tài liệu và sẵn sàng duyệt kết quả.",
        percent: 100,
        payload: toSnapshot(session),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Đã xảy ra lỗi không xác định khi phân tích.";
      sendEvent({
        type: "error",
        step: 0,
        totalSteps: 6,
        stageLabel: "Lỗi phân tích tài liệu",
        detail: message,
        percent: 0,
        error: message,
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // --- Teacher review decisions & manual edits ---
  app.patch("/api/session/:id/comparisons/:itemId", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const item = session.comparisons.find((c) => c.id === req.params.itemId);
    if (!item) {
      res.status(404).json({ error: "Không tìm thấy mục đối chiếu." });
      return;
    }

    const decision = req.body?.decision as DecisionState | undefined;
    if (decision && ["pending", "accepted", "rejected", "edited"].includes(decision)) {
      item.decision = decision;
    }

    if (typeof req.body?.teacherEditedSnippet === "string") {
      const cleaned = req.body.teacherEditedSnippet.trim();
      if (cleaned) {
        item.teacherEditedSnippet = cleaned;
        item.decision = "edited";
      } else {
        delete item.teacherEditedSnippet;
      }
    }

    session.verification = await runThreePassVerification(
      session.lessons,
      session.comparisons,
      session.extractedFacts,
      false
    );

    res.json(toSnapshot(session));
  });

  // --- AI grounded SGK rewrite for a single unverified item ---
  app.post("/api/session/:id/comparisons/:itemId/rewrite", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const keyStatus = getGeminiConfigStatus();
    if (!keyStatus.configured) {
      res.status(503).json({
        error: keyStatus.message,
        code: "GEMINI_API_KEY_MISSING",
      });
      return;
    }

    const idx = session.comparisons.findIndex((c) => c.id === req.params.itemId);
    if (idx < 0) {
      res.status(404).json({ error: "Không tìm thấy mục đối chiếu." });
      return;
    }

    const supplementaryNote =
      typeof req.body?.supplementaryNote === "string"
        ? req.body.supplementaryNote
        : undefined;

    try {
      const updatedItem = await rewriteUnverifiedItemWithSgk(
        session.comparisons[idx],
        session.references,
        session.extractedFacts,
        session.comparisons,
        supplementaryNote
      );
      session.comparisons[idx] = updatedItem;

      session.verification = await runThreePassVerification(
        session.lessons,
        session.comparisons,
        session.extractedFacts,
        false
      );

      res.json({
        updatedItem,
        snapshot: toSnapshot(session),
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Lỗi khi viết lại nội dung chưa đủ căn cứ bằng SGK.",
      });
    }
  });

  // --- Batch AI grounded SGK rewrite for all unverified items ---
  app.post("/api/session/:id/comparisons/rewrite-unverified", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const keyStatus = getGeminiConfigStatus();
    if (!keyStatus.configured) {
      res.status(503).json({
        error: keyStatus.message,
        code: "GEMINI_API_KEY_MISSING",
      });
      return;
    }

    const targets = session.comparisons
      .map((c, idx) => ({ c, idx }))
      .filter(({ c }) => c.status === "unverified");

    if (targets.length === 0) {
      res.json({
        summary: {
          total: 0,
          rewrittenVerified: 0,
          rewrittenWithWarnings: 0,
          stillInsufficient: 0,
        },
        snapshot: toSnapshot(session),
      });
      return;
    }

    let rewrittenVerified = 0;
    let rewrittenWithWarnings = 0;
    let stillInsufficient = 0;

    try {
      for (const { c, idx } of targets) {
        const updated = await rewriteUnverifiedItemWithSgk(
          c,
          session.references,
          session.extractedFacts,
          session.comparisons
        );
        session.comparisons[idx] = updated;
        if (updated.rewriteAudit?.outcome === "rewritten_verified") {
          rewrittenVerified++;
        } else if (updated.rewriteAudit?.outcome === "rewritten_with_warnings") {
          rewrittenWithWarnings++;
        } else {
          stillInsufficient++;
        }
      }

      session.verification = await runThreePassVerification(
        session.lessons,
        session.comparisons,
        session.extractedFacts,
        false
      );

      res.json({
        summary: {
          total: targets.length,
          rewrittenVerified,
          rewrittenWithWarnings,
          stillInsufficient,
        },
        snapshot: toSnapshot(session),
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Lỗi khi chạy viết lại hàng loạt các mục chưa đủ căn cứ.",
      });
    }
  });

  // --- Bulk review actions ---
  app.post("/api/session/:id/comparisons/bulk", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const action = String(req.body?.action ?? "");
    for (const item of session.comparisons) {
      if (action === "accept_all_sourced") {
        if (
          (item.status === "updated" || item.status === "replace_suggested") &&
          item.sourceFile &&
          item.sourceQuote
        ) {
          item.decision = "accepted";
        }
      } else if (action === "reject_all_pending") {
        if (item.decision === "pending") {
          item.decision = "rejected";
        }
      } else if (action === "reset_pending") {
        if (item.status === "updated" || item.status === "replace_suggested") {
          item.decision = "pending";
        }
      }
    }

    session.verification = await runThreePassVerification(
      session.lessons,
      session.comparisons,
      session.extractedFacts,
      false
    );

    res.json(toSnapshot(session));
  });

  // --- Explicit full 3-pass re-verification ---
  app.post("/api/session/:id/reverify", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const keyStatus = getGeminiConfigStatus();
    if (!keyStatus.configured) {
      res.status(503).json({
        error: keyStatus.message,
        code: "GEMINI_API_KEY_MISSING",
      });
      return;
    }

    try {
      session.verification = await runThreePassVerification(
        session.lessons,
        session.comparisons,
        session.extractedFacts,
        true
      );
      res.json(toSnapshot(session));
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Lỗi khi chạy lại kiểm tra 3 lượt.",
      });
    }
  });

  // --- Export lesson plan (.docx, clean or tracked) ---
  app.get("/api/session/:id/export/lesson/:lessonId", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const lesson = session.lessons.find((l) => l.meta.id === req.params.lessonId);
    if (!lesson) {
      res.status(404).json({ error: "Không tìm thấy giáo án cần xuất." });
      return;
    }

    const mode = req.query.mode === "tracked" ? "tracked" : "clean";
    try {
      const result = await exportLessonDocx(lesson, session.comparisons, mode);
      const base = lesson.meta.name.replace(/\.[^.]+$/, "");
      const outName =
        mode === "tracked"
          ? `${base}_Theo_doi_thay_doi.docx`
          : `${base}_Hoan_chinh.docx`;

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      res.setHeader("Content-Disposition", buildContentDisposition(outName));
      res.setHeader("X-Applied-Changes", String(result.appliedCount));
      res.setHeader("X-Preserved-Original", String(result.preservedOriginal));
      res.send(result.buffer);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error ? err.message : "Không thể xuất tệp Word giáo án.",
      });
    }
  });

  // --- Export comparison report (.docx) ---
  app.get("/api/session/:id/export/report", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    try {
      const buffer = await exportComparisonReportDocx(
        session.comparisons,
        session.verification
      );
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      res.setHeader(
        "Content-Disposition",
        buildContentDisposition("Bao_cao_doi_chieu_giao_an.docx")
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error ? err.message : "Không thể xuất báo cáo đối chiếu.",
      });
    }
  });

  // --- Export unverified list (.docx or .xlsx) ---
  app.get("/api/session/:id/export/unverified", async (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }

    const format = req.query.format === "xlsx" ? "xlsx" : "docx";
    try {
      if (format === "xlsx") {
        const buffer = await exportUnverifiedXlsx(session.comparisons);
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
          "Content-Disposition",
          buildContentDisposition("Danh_sach_chua_du_can_cu.xlsx")
        );
        res.send(buffer);
      } else {
        const buffer = await exportUnverifiedDocx(session.comparisons);
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        res.setHeader(
          "Content-Disposition",
          buildContentDisposition("Danh_sach_chua_du_can_cu.docx")
        );
        res.send(buffer);
      }
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể xuất danh sách chưa đủ căn cứ.",
      });
    }
  });

  // JSON 404 for unknown /api/* routes
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Không tìm thấy đường dẫn API." });
  });

  // Express JSON error handler (catches malformed JSON body, payload too large, unexpected errors)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const maybeErr = err as { status?: number; type?: string; message?: string };
      if (maybeErr?.type === "entity.parse.failed" || (err instanceof SyntaxError && maybeErr?.status === 400)) {
        res.status(400).json({ error: "Dữ liệu JSON gửi lên không hợp lệ." });
        return;
      }
      if (maybeErr?.type === "entity.too.large" || maybeErr?.status === 413) {
        res.status(413).json({ error: "Dữ liệu gửi lên vượt quá giới hạn dung lượng cho phép." });
        return;
      }
      if (req.path.startsWith("/api")) {
        res.status(500).json({ error: "Lỗi máy chủ nội bộ. Vui lòng thử lại sau." });
        return;
      }
      next(err);
    }
  );

  return app;
}
