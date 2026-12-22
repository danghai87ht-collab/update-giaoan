import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { ingestUploadedFile, type StoredDocument } from "../../../server/documentReader.ts";
import {
  rewriteUnverifiedItemWithSgk,
  runFullDocumentAnalysis,
  runThreePassVerification,
} from "../../../server/analyzer.ts";
import {
  exportComparisonReportDocx,
  exportLessonDocx,
  exportUnverifiedDocx,
  exportUnverifiedXlsx,
} from "../../../server/exportEngine.ts";
import { buildSampleOldLessonDocx, buildSampleReferenceDocx } from "../../../server/sampleDocs.ts";
import type {
  AnalysisSessionSnapshot,
  ComparisonItem,
  DecisionState,
  DocumentCategory,
  ExtractedFact,
  VerificationSummary,
} from "../../../src/types.ts";
import { getOpenAIApiKey } from "../services/secretManager.ts";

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

// Ephemeral in-memory session storage: teacher documents are cleared automatically or on delete.
const sessions = new Map<string, SessionData>();
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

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

function setDownloadHeader(res: Response, filename: string, mimeType: string) {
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
    fileSize: 25 * 1024 * 1024,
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

function decodeUploadedName(originalname: string): string {
  try {
    const candidate = Buffer.from(originalname, "latin1").toString("utf8");
    if (candidate && !candidate.includes("\uFFFD")) {
      return candidate;
    }
  } catch {
    // ignore
  }
  return originalname;
}

export const sessionRoutes = Router();
export const documentRoutes = Router();
export const analysisRoutes = Router();
export const lessonPlanRoutes = Router();

// Create or inspect session
sessionRoutes.post("/", (req, res) => {
  const requestedId =
    typeof req.body?.sessionId === "string" ? req.body.sessionId : undefined;
  const session = getOrCreateSession(requestedId);
  res.json(toSnapshot(session));
});

sessionRoutes.get("/:id", (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) {
    res.status(404).json({ error: "Phiên làm việc không tồn tại hoặc đã hết hạn." });
    return;
  }
  session.lastAccess = Date.now();
  res.json(toSnapshot(session));
});

sessionRoutes.delete("/:id", (req, res) => {
  sessions.delete(req.params.id);
  res.json({ ok: true, message: "Đã xóa toàn bộ tài liệu trong bộ nhớ phiên." });
});

// Upload one or more documents to lesson | textbook | admin
sessionRoutes.post("/:id/upload", (req: Request, res: Response) => {
  upload.array("files", 20)(req, res, async (uploadErr) => {
    if (uploadErr) {
      res.status(400).json({
        error:
          uploadErr instanceof Error
            ? uploadErr.message
            : "Tải tệp lên thất bại. Vui lòng kiểm tra dung lượng (tối đa 25MB/tệp).",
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
      const decodedName = decodeUploadedName(file.originalname);
      try {
        const docId = crypto.randomUUID();
        const orderIndex =
          category === "lesson" ? session.lessons.length : session.references.length;
        const stored = await ingestUploadedFile(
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

sessionRoutes.delete("/:id/documents/:docId", (req, res) => {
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

sessionRoutes.post("/:id/lessons/reorder", (req, res) => {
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

sessionRoutes.post("/:id/load-sample", async (req, res) => {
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
      error: err instanceof Error ? err.message : "Không thể tạo bộ tệp DOCX mẫu.",
    });
  }
});

// Stream real Gemini analysis + 3-pass check over SSE
sessionRoutes.post("/:id/analyze", async (req, res) => {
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
    const result = await runFullDocumentAnalysis(
      session.id,
      session.lessons,
      session.references,
      (event) => writeEvent(event)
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

sessionRoutes.patch("/:id/comparisons/:itemId", async (req, res) => {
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

  session.verification = await runThreePassVerification(
    session.lessons,
    session.comparisons,
    session.extractedFacts,
    false
  );
  res.json(toSnapshot(session));
});

sessionRoutes.post("/:id/comparisons/:itemId/rewrite", async (req, res) => {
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
    const updated = await rewriteUnverifiedItemWithSgk(
      session.comparisons[idx],
      session.references,
      session.extractedFacts,
      session.comparisons,
      supplementaryNote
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
        err instanceof Error ? err.message : "Không thể viết lại mục chưa đủ căn cứ.",
    });
  }
});

sessionRoutes.post("/:id/comparisons/rewrite-unverified", async (req, res) => {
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
      const updated = await rewriteUnverifiedItemWithSgk(
        session.comparisons[idx],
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

sessionRoutes.post("/:id/comparisons/bulk", async (req, res) => {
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

sessionRoutes.post("/:id/reverify", async (req, res) => {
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

sessionRoutes.get("/:id/export/lesson/:lessonId", async (req, res) => {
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

sessionRoutes.get("/:id/export/report", async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) {
    res.status(404).json({ error: "Phiên làm việc không tồn tại." });
    return;
  }
  session.lastAccess = Date.now();
  try {
    const buf = await exportComparisonReportDocx(session.comparisons, session.verification);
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

sessionRoutes.get("/:id/export/unverified", async (req, res) => {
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

// Unified /api/v1/documents/upload (supports single multipart `file` field)
documentRoutes.post("/upload", (req: Request, res: Response) => {
  upload.single("file")(req, res, async (uploadErr) => {
    if (uploadErr) {
      res.status(400).json({
        success: false,
        message:
          uploadErr instanceof Error
            ? uploadErr.message
            : "Tải tệp lên thất bại. Kiểm tra dung lượng tối đa 25MB.",
      });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({
        success: false,
        message: "Không nhận được tệp đính kèm (trường file).",
      });
      return;
    }

    const docTypeRaw = String(req.body?.documentType ?? "lesson");
    const category: DocumentCategory = ["lesson", "textbook", "admin"].includes(docTypeRaw)
      ? (docTypeRaw as DocumentCategory)
      : "lesson";
    const session = getOrCreateSession(
      typeof req.body?.sessionId === "string" ? req.body.sessionId : undefined
    );

    try {
      const decodedName = decodeUploadedName(file.originalname);
      const doc = await ingestUploadedFile(
        crypto.randomUUID(),
        decodedName,
        file.mimetype,
        file.buffer,
        category,
        category === "lesson" ? session.lessons.length : session.references.length
      );
      if (category === "lesson") {
        session.lessons.push(doc);
      } else {
        session.references.push(doc);
      }
      res.status(201).json({
        success: true,
        sessionId: session.id,
        document: doc.meta,
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Không thể xử lý tệp tải lên.",
      });
    }
  });
});

// Unified /api/v1/analysis/start
analysisRoutes.post("/start", async (req, res) => {
  const { sessionId, provider = "gemini" } = req.body ?? {};
  if (provider === "openai" && !getOpenAIApiKey()) {
    res.status(400).json({
      success: false,
      message: "CHỜ CẤU HÌNH: Chưa đặt OPENAI_API_KEY trên Backend Cloud Run.",
    });
    return;
  }

  const session = typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
  if (!session) {
    res.status(404).json({
      success: false,
      message: "Không tìm thấy phiên tài liệu để bắt đầu phân tích.",
    });
    return;
  }

  try {
    const result = await runFullDocumentAnalysis(
      session.id,
      session.lessons,
      session.references,
      () => undefined
    );
    session.extractedFacts = result.extractedFacts;
    session.comparisons = result.comparisons;
    session.verification = result.verification;
    session.warnings = result.warnings;
    session.completedAt = new Date().toISOString();

    res.status(200).json({
      success: true,
      snapshot: toSnapshot(session),
    });
  } catch (err) {
    res.status(502).json({
      success: false,
      message: err instanceof Error ? err.message : "Lỗi phân tích tài liệu.",
    });
  }
});

// Summary endpoint for /api/v1/lesson-plans
lessonPlanRoutes.get("/", (_req, res) => {
  res.status(200).json({
    activeSessions: sessions.size,
    storageMode: "in-memory-ephemeral",
  });
});
