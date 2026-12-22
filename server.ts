import "dotenv/config";
import crypto from "crypto";
import path from "path";
import express from "express";
import multer from "multer";
import { createServer as createViteServer } from "vite";
import { ingestUploadedFile, type StoredDocument } from "./server/documentReader.ts";
import { ingestDocumentWithCache } from "./server/documentService.ts";
import {
  exportComparisonReportDocx,
  exportLessonDocx,
  exportUnverifiedDocx,
  exportUnverifiedXlsx,
  runSessionItemRewrite,
  runSessionLessonAnalysis,
  runThreePassVerification,
} from "./server/lessonPlanService.ts";
import { apiV1Router } from "./server/apiRoutes.ts";
import { attachOptionalAuth, type AuthenticatedRequest } from "./server/authMiddleware.ts";
import { securityHeadersMiddleware } from "./server/securityMiddleware.ts";
import { buildSampleOldLessonDocx, buildSampleReferenceDocx } from "./server/sampleDocs.ts";
import type {
  AnalysisSessionSnapshot,
  ComparisonItem,
  DecisionState,
  DocumentCategory,
  ExtractedFact,
  VerificationSummary,
} from "./src/types.ts";

interface SessionData {
  id: string;
  createdAt: number;
  lastAccess: number;
  lessons: StoredDocument[];
  references: StoredDocument[];
  extractedFacts: ExtractedFact[];
  comparisons: ComparisonItem[];
  verification: VerificationSummary | null;
  warnings: string[];
  completedAt: string | null;
}

// Strict in-memory only storage: teacher documents are never saved to disk or shared.
const sessions = new Map<string, SessionData>();
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastAccess > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}, 10 * 60 * 1000).unref();

function getOrCreateSession(sessionId?: string): SessionData {
  if (sessionId && sessions.has(sessionId)) {
    const s = sessions.get(sessionId)!;
    s.lastAccess = Date.now();
    return s;
  }
  const id = sessionId && /^[a-zA-Z0-9-]{8,64}$/.test(sessionId) ? sessionId : crypto.randomUUID();
  const s: SessionData = {
    id,
    createdAt: Date.now(),
    lastAccess: Date.now(),
    lessons: [],
    references: [],
    extractedFacts: [],
    comparisons: [],
    verification: null,
    warnings: [],
    completedAt: null,
  };
  sessions.set(id, s);
  return s;
}

function toSnapshot(session: SessionData): AnalysisSessionSnapshot {
  return {
    sessionId: session.id,
    lessons: [...session.lessons]
      .sort((a, b) => a.meta.orderIndex - b.meta.orderIndex)
      .map((d) => d.meta),
    references: session.references.map((d) => d.meta),
    extractedFacts: session.extractedFacts,
    comparisons: session.comparisons,
    verification: session.verification,
    warnings: session.warnings,
    completedAt: session.completedAt,
  };
}

function sanitizeDownloadFilename(name: string): string {
  const clean = name.replace(/[\r\n"\\/]/g, "_").trim();
  return clean || "tai_lieu";
}

function setDownloadHeader(res: express.Response, filename: string, mimeType: string) {
  const safe = sanitizeDownloadFilename(filename);
  const asciiFallback = safe.replace(/[^\x20-\x7E]/g, "_");
  res.setHeader("Content-Type", mimeType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safe)}`
  );
}

const ALLOWED_EXTENSIONS = /\.(docx|pdf|png|jpe?g|webp|gif|bmp|txt|md)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024, // Transport ceiling; dynamic maxUploadMb is enforced per admin config
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    const decodedName = Buffer.from(file.originalname, "latin1").toString("utf8");
    if (!ALLOWED_EXTENSIONS.test(decodedName) && !ALLOWED_EXTENSIONS.test(file.originalname)) {
      cb(
        new Error(
          `Định dạng tệp "${decodedName}" chưa được hỗ trợ. Vui lòng dùng DOCX, PDF, JPG, PNG, WebP hoặc TXT.`
        )
      );
      return;
    }
    cb(null, true);
  },
});

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable("x-powered-by");
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: "2mb" }));
  app.use(attachOptionalAuth);

  // Authenticated API Gateway v1 (Config, Auth/RBAC, Multi-Provider AI, Usage, Models)
  app.use("/api/v1", apiV1Router);

  // Create or inspect session
  app.post("/api/session", (req, res) => {
    const requestedId =
      typeof req.body?.sessionId === "string" ? req.body.sessionId : undefined;
    const session = getOrCreateSession(requestedId);
    res.json(toSnapshot(session));
  });

  app.get("/api/session/:id", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại hoặc đã hết hạn." });
      return;
    }
    session.lastAccess = Date.now();
    res.json(toSnapshot(session));
  });

  // Explicit privacy purge
  app.delete("/api/session/:id", (req, res) => {
    sessions.delete(req.params.id);
    res.json({ ok: true, message: "Đã xóa toàn bộ tài liệu trong bộ nhớ phiên." });
  });

  // Upload one or more documents to lesson | textbook | admin
  app.post("/api/session/:id/upload", (req, res) => {
    upload.array("files", 20)(req, res, async (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({
          error:
            uploadErr instanceof Error
              ? uploadErr.message
              : "Tải tệp lên thất bại. Vui lòng kiểm tra dung lượng tệp tải lên.",
        });
        return;
      }

      const categoryRaw = String(req.body?.category ?? "");
      if (!["lesson", "textbook", "admin"].includes(categoryRaw)) {
        res.status(400).json({ error: "Danh mục tài liệu không hợp lệ." });
        return;
      }
      const category = categoryRaw as DocumentCategory;
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: "Vui lòng chọn ít nhất một tệp để tải lên." });
        return;
      }

      const session = getOrCreateSession(req.params.id);
      const errors: string[] = [];

      for (const file of files) {
        // Multer decodes multipart UTF-8 names as latin1 by default; fix Vietnamese diacritics
        let decodedName = file.originalname;
        try {
          const candidate = Buffer.from(file.originalname, "latin1").toString("utf8");
          if (candidate && !candidate.includes("\uFFFD")) {
            decodedName = candidate;
          }
        } catch {
          decodedName = file.originalname;
        }

        try {
          const docId = crypto.randomUUID();
          const orderIndex =
            category === "lesson" ? session.lessons.length : session.references.length;
          const stored = await ingestDocumentWithCache(
            docId,
            decodedName,
            file.mimetype,
            file.buffer,
            category,
            orderIndex
          );
          if (category === "lesson") {
            session.lessons.push(stored);
          } else {
            session.references.push(stored);
          }
        } catch (err) {
          errors.push(
            err instanceof Error ? err.message : `Không thể đọc tệp "${decodedName}".`
          );
        }
      }

      res.json({
        ...toSnapshot(session),
        uploadErrors: errors,
      });
    });
  });

  // Remove a single uploaded document
  app.delete("/api/session/:id/documents/:docId", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
    const docId = req.params.docId;
    session.lessons = session.lessons
      .filter((d) => d.meta.id !== docId)
      .map((d, i) => ({ ...d, meta: { ...d.meta, orderIndex: i } }));
    session.references = session.references.filter((d) => d.meta.id !== docId);
    res.json(toSnapshot(session));
  });

  // Reorder lesson plans (preserve order of lessons/periods/topics)
  app.post("/api/session/:id/lessons/reorder", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    const orderIds = Array.isArray(req.body?.orderIds) ? (req.body.orderIds as string[]) : [];
    const lookup = new Map(session.lessons.map((d) => [d.meta.id, d]));
    const nextLessons: StoredDocument[] = [];
    for (const id of orderIds) {
      const found = lookup.get(id);
      if (found) {
        nextLessons.push(found);
        lookup.delete(id);
      }
    }
    for (const leftover of lookup.values()) nextLessons.push(leftover);
    nextLessons.forEach((d, idx) => {
      d.meta.orderIndex = idx;
    });
    session.lessons = nextLessons;
    res.json(toSnapshot(session));
  });

  // Load real generated sample DOCX files (still processed by REAL Gemini AI!)
  app.post("/api/session/:id/load-sample", async (req, res) => {
    try {
      const session = getOrCreateSession(req.params.id);
      const [lessonBuf, refBuf] = await Promise.all([
        buildSampleOldLessonDocx(),
        buildSampleReferenceDocx(),
      ]);

      session.lessons = [];
      session.references = [];
      session.extractedFacts = [];
      session.comparisons = [];
      session.verification = null;
      session.warnings = [];
      session.completedAt = null;

      const lessonDoc = await ingestUploadedFile(
        crypto.randomUUID(),
        "Giao_an_Dia_li_12_Bai_18_Mau.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        lessonBuf,
        "lesson",
        0
      );
      const refDoc = await ingestUploadedFile(
        crypto.randomUUID(),
        "Tai_lieu_Cap_nhat_SGK_Dia_gioi_Mau.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        refBuf,
        "textbook",
        0
      );

      session.lessons.push(lessonDoc);
      session.references.push(refDoc);
      res.json(toSnapshot(session));
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error ? err.message : "Không thể tạo bộ tệp DOCX mẫu.",
      });
    }
  });

  // Real Gemini analysis + 3-pass check streamed over SSE
  app.post("/api/session/:id/analyze", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const result = await runSessionLessonAnalysis(
        session.id,
        session.lessons,
        session.references,
        (event) => writeEvent(event),
        (req as AuthenticatedRequest).authUser?.email
      );
      session.extractedFacts = result.extractedFacts;
      session.comparisons = result.comparisons;
      session.verification = result.verification;
      session.warnings = result.warnings;
      session.completedAt = new Date().toISOString();

      writeEvent({
        type: "complete",
        step: 6,
        totalSteps: 6,
        stageLabel: "Hoàn tất đối chiếu & kiểm tra 3 lượt",
        detail: result.verification.isFullyVerified
          ? "Đã hoàn thành kiểm tra toàn bộ giáo án."
          : `Hoàn tất rà soát. Lưu ý: ${result.verification.completionBlockReason ?? "Còn mục cần giáo viên xác nhận."}`,
        percent: 100,
        payload: toSnapshot(session),
      });
    } catch (err) {
      writeEvent({
        type: "error",
        step: 0,
        totalSteps: 6,
        stageLabel: "Đã xảy ra lỗi",
        detail: err instanceof Error ? err.message : "Không thể hoàn tất phân tích.",
        percent: 0,
        error: err instanceof Error ? err.message : "Không thể hoàn tất phân tích.",
      });
    } finally {
      res.end();
    }
  });

  // Update teacher's decision or edited text for a single comparison item
  app.patch("/api/session/:id/comparisons/:itemId", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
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
      item.teacherEditedSnippet = req.body.teacherEditedSnippet.trim();
      if (item.decision !== "rejected") {
        item.decision = "edited";
      }
    }

    // Recompute deterministic verification metrics immediately (no extra latency)
    session.verification = await runThreePassVerification(
      session.lessons,
      session.comparisons,
      session.extractedFacts,
      false
    );
    res.json(toSnapshot(session));
  });

  // Grounded AI rewrite for a single unverified item using all uploaded SGK docs (+ optional teacher note)
  app.post("/api/session/:id/comparisons/:itemId/rewrite", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
    const idx = session.comparisons.findIndex((c) => c.id === req.params.itemId);
    if (idx === -1) {
      res.status(404).json({ error: "Không tìm thấy mục đối chiếu." });
      return;
    }

    const supplementaryNote =
      typeof req.body?.supplementaryNote === "string"
        ? req.body.supplementaryNote.slice(0, 6000)
        : undefined;

    try {
      const updated = await runSessionItemRewrite(
        session.comparisons[idx],
        session.references,
        session.extractedFacts,
        session.comparisons,
        supplementaryNote,
        (req as AuthenticatedRequest).authUser?.email
      );
      session.comparisons[idx] = updated;
      session.verification = await runThreePassVerification(
        session.lessons,
        session.comparisons,
        session.extractedFacts,
        false
      );
      res.json({
        snapshot: toSnapshot(session),
        updatedItem: updated,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể viết lại mục chưa đủ căn cứ.",
      });
    }
  });

  // Batch grounded AI rewrite for all remaining unverified items
  app.post("/api/session/:id/comparisons/rewrite-unverified", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();

    const targetIndices = session.comparisons
      .map((c, i) => (c.status === "unverified" ? i : -1))
      .filter((i) => i >= 0);

    if (targetIndices.length === 0) {
      res.json({
        snapshot: toSnapshot(session),
        summary: { total: 0, rewrittenVerified: 0, rewrittenWithWarnings: 0, stillInsufficient: 0 },
      });
      return;
    }

    let rewrittenVerified = 0;
    let rewrittenWithWarnings = 0;
    let stillInsufficient = 0;

    try {
      for (const idx of targetIndices) {
        const updated = await runSessionItemRewrite(
          session.comparisons[idx],
          session.references,
          session.extractedFacts,
          session.comparisons,
          undefined,
          (req as AuthenticatedRequest).authUser?.email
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
        true
      );

      res.json({
        snapshot: toSnapshot(session),
        summary: {
          total: targetIndices.length,
          rewrittenVerified,
          rewrittenWithWarnings,
          stillInsufficient,
        },
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể chạy viết lại hàng loạt các mục chưa đủ căn cứ.",
      });
    }
  });

  // Bulk decision (e.g., accept all verified updates with clear source citation)
  app.post("/api/session/:id/comparisons/bulk", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
    const action = String(req.body?.action ?? "");
    if (!["accept_all_sourced", "reject_all_pending", "reset_pending"].includes(action)) {
      res.status(400).json({ error: "Thao tác hàng loạt không hợp lệ." });
      return;
    }

    for (const item of session.comparisons) {
      if (item.status === "updated" || item.status === "replace_suggested") {
        if (action === "accept_all_sourced" && item.verifiedInParagraph) {
          item.decision = item.teacherEditedSnippet ? "edited" : "accepted";
        } else if (action === "reject_all_pending" && item.decision === "pending") {
          item.decision = "rejected";
        } else if (action === "reset_pending") {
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

  // Re-run full 3-pass accuracy check including AI Pass 3 semantic consistency audit
  app.post("/api/session/:id/reverify", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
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
        error: err instanceof Error ? err.message : "Không thể chạy kiểm tra lại.",
      });
    }
  });

  // Export updated lesson plan DOCX (clean or tracked)
  app.get("/api/session/:id/export/lesson/:lessonId", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
    const lesson = session.lessons.find((d) => d.meta.id === req.params.lessonId);
    if (!lesson) {
      res.status(404).json({ error: "Không tìm thấy giáo án cần xuất." });
      return;
    }

    const mode = req.query.mode === "tracked" ? "tracked" : "clean";
    try {
      const result = await exportLessonDocx(lesson, session.comparisons, mode);
      const base = lesson.meta.name.replace(/\.[^.]+$/, "");
      const suffix = mode === "tracked" ? "_Theo_doi_thay_doi.docx" : "_Hoan_chinh.docx";
      res.setHeader("X-Applied-Changes", String(result.appliedCount));
      res.setHeader("X-Preserved-Original", String(result.preservedOriginal));
      setDownloadHeader(
        res,
        `${base}${suffix}`,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      res.send(result.buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể xuất tệp giáo án Word.",
      });
    }
  });

  // Export comparison report DOCX
  app.get("/api/session/:id/export/report", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
    try {
      const buf = await exportComparisonReportDocx(
        session.comparisons,
        session.verification
      );
      setDownloadHeader(
        res,
        "Bao_cao_doi_chieu_giao_an.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
      res.send(buf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Không thể xuất báo cáo đối chiếu.",
      });
    }
  });

  // Export unverified items (.docx or .xlsx)
  app.get("/api/session/:id/export/unverified", async (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Phiên làm việc không tồn tại." });
      return;
    }
    session.lastAccess = Date.now();
    const format = req.query.format === "xlsx" ? "xlsx" : "docx";
    try {
      if (format === "xlsx") {
        const buf = await exportUnverifiedXlsx(session.comparisons);
        setDownloadHeader(
          res,
          "Danh_sach_chua_du_can_cu.xlsx",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.send(buf);
      } else {
        const buf = await exportUnverifiedDocx(session.comparisons);
        setDownloadHeader(
          res,
          "Danh_sach_chua_du_can_cu.docx",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        res.send(buf);
      }
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Không thể xuất danh sách nội dung chưa đủ căn cứ.",
      });
    }
  });

  // Mount Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
