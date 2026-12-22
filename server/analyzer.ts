import {
  executeWithActiveProvider,
  getActivePublicProfile,
  getGatewaySettings,
} from "./aiProvider.ts";
import { redactSecrets } from "./securityMiddleware.ts";
import type {
  AnalysisProgressEvent,
  ChangeStatus,
  ChangeType,
  ComparisonItem,
  DocumentParagraphNode,
  ExtractedFact,
  VerificationPassFinding,
  VerificationSummary,
} from "../src/types.ts";
import type { StoredDocument } from "./documentReader.ts";

const MAX_INLINE_FILE_BYTES = 14 * 1024 * 1024; // 14MB safe inline base64 cap per call

function hasConfiguredProvider(): boolean {
  if (getGatewaySettings().disconnected) return false;
  const active = getActivePublicProfile();
  if (!active) return false;
  return active.hasApiKey || active.provider === "ollama" || active.provider === "custom";
}

function formatAiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const msg = redactSecrets(raw);
  if (/NGẮT KẾT NỐI|Chưa cấu hình API Key|Chưa có cấu hình/i.test(msg)) {
    return msg;
  }
  if (/API_KEY_INVALID|INVALID_ARGUMENT|400/i.test(msg)) {
    return `Lỗi yêu cầu API AI (${msg.slice(0, 180)}). Vui lòng kiểm tra tệp tải lên hoặc cấu hình máy chủ trong Cài đặt hệ thống.`;
  }
  if (/PERMISSION_DENIED|403|401|UNAUTHORIZED/i.test(msg)) {
    return "Không có quyền truy cập API AI (401/403). Vui lòng kiểm tra API Key trong mục Cài đặt hệ thống → Kết nối máy chủ và API.";
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return "Nhà cung cấp AI đang đạt giới hạn lượt gọi (429). Vui lòng chờ ít giây rồi thử lại.";
  }
  return `Lỗi phân tích tài liệu từ máy chủ AI: ${msg.slice(0, 260)}`;
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg) || i === retries) {
        throw err;
      }
      await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
    }
  }
  throw lastErr;
}

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf("[") >= 0 && (trimmed.indexOf("{") === -1 || trimmed.indexOf("[") < trimmed.indexOf("{"))
      ? trimmed.indexOf("[")
      : trimmed.indexOf("{");
    if (start >= 0) {
      const endChar = trimmed[start] === "[" ? "]" : "}";
      const end = trimmed.lastIndexOf(endChar);
      if (end > start) {
        try {
          return JSON.parse(trimmed.slice(start, end + 1)) as T;
        } catch {
          return fallback;
        }
      }
    }
    return fallback;
  }
}

/**
 * Chunk text paragraphs for safe Gemini processing of large documents.
 */
function chunkParagraphs(
  paragraphs: DocumentParagraphNode[],
  maxChars = 14000,
  maxItems = 45
): DocumentParagraphNode[][] {
  const chunks: DocumentParagraphNode[][] = [];
  let current: DocumentParagraphNode[] = [];
  let charCount = 0;
  for (const p of paragraphs) {
    const len = p.text.length + 120;
    if (current.length > 0 && (charCount + len > maxChars || current.length >= maxItems)) {
      chunks.push(current);
      current = [];
      charCount = 0;
    }
    current.push(p);
    charCount += len;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Step 2: Read textbook / administrative boundary documents (text + multimodal OCR for PDF/image).
 */
async function extractFactsFromReference(
  doc: StoredDocument,
  accountEmail?: string
): Promise<{ facts: ExtractedFact[]; ocrText?: string }> {
  const systemInstruction = `Bạn là chuyên gia phân tích sách giáo khoa Việt Nam và văn bản hành chính nhà nước.
NHIỆM VỤ BẮT BUỘC:
1. Đọc toàn bộ nội dung văn bản, bảng biểu, bản đồ, chú thích, biểu đồ, số liệu trong tài liệu được cung cấp.
2. Trích xuất CHÍNH XÁC từng sự kiện/số liệu/địa danh có thể dùng để đối chiếu cập nhật giáo án:
   - Tên tỉnh, thành phố
   - Tên xã, phường, huyện, đơn vị hành chính
   - Tên vùng kinh tế, vùng địa lí
   - Số lượng đơn vị hành chính
   - Diện tích (giữ nguyên đơn vị và mốc thời gian)
   - Dân số (giữ nguyên đơn vị và mốc thời gian)
   - Mật độ dân số
   - Sản lượng, tỉ trọng, tốc độ tăng trưởng, các số liệu thống kê khác
   - Tên địa danh, công trình, cơ quan, kiến thức chuyên môn có cập nhật
3. NGUYÊN TẮC TUYỆT ĐỐI:
   - Chỉ trích xuất thông tin CÓ THẬT trong tài liệu được tải lên.
   - TUYỆT ĐỐI KHÔNG lấy số liệu từ trí nhớ, KHÔNG tự làm tròn số, KHÔNG tự tính toán lại.
   - Giữ nguyên đơn vị tính và mốc thời gian thống kê.
   - Ghi rõ nguồn: số trang, tên bài, tên bảng hoặc biểu đồ (nếu thấy trong tài liệu).`;

  const schema = {
    type: "object",
    properties: {
      ocrSummary: {
        type: "string",
        description: "Tóm tắt nội dung văn bản/bảng biểu/chú thích đọc được (đặc biệt khi tài liệu là ảnh hoặc PDF scan).",
      },
      facts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            category: {
              type: "string",
              enum: [
                "Tỉnh/Thành phố",
                "Xã/Phường/ĐVHC",
                "Vùng kinh tế/địa lí",
                "Số lượng ĐVHC",
                "Diện tích",
                "Dân số",
                "Mật độ dân số",
                "Sản lượng",
                "Tỉ trọng",
                "Tốc độ tăng trưởng",
                "Số liệu thống kê khác",
                "Địa danh/Công trình/Cơ quan",
                "Kiến thức chuyên môn",
              ],
            },
            subject: {
              type: "string",
              description: "Chủ thể / đối tượng của thông tin (ví dụ: 'TP. Huế', 'Vùng Đồng bằng sông Hồng', 'Sản lượng lúa năm 2024').",
            },
            factValue: {
              type: "string",
              description: "Giá trị / nội dung chính xác trích từ tài liệu nguồn.",
            },
            unit: { type: "string", description: "Đơn vị tính gốc (nếu có)." },
            timePeriod: { type: "string", description: "Mốc thời gian thống kê (nếu có)." },
            sourceLocation: {
              type: "string",
              description: "Số trang, tên bài, tên bảng hoặc biểu đồ trong tài liệu.",
            },
            verbatimQuote: {
              type: "string",
              description: "Câu hoặc dòng trích nguyên văn từ tài liệu nguồn làm căn cứ.",
            },
            oldEquivalentHint: {
              type: "string",
              description: "Tên gọi/địa giới cũ tương ứng nếu tài liệu có nêu rõ (để trống nếu tài liệu không nêu).",
            },
          },
          required: ["category", "subject", "factValue", "sourceLocation", "verbatimQuote"],
        },
      },
    },
    required: ["facts"],
  };

  type RawFactResp = {
    ocrSummary?: string;
    facts: Array<Omit<ExtractedFact, "id" | "sourceFile">>;
  };

  const results: ExtractedFact[] = [];
  let ocrCombined = "";

  // Case A: Image or PDF needing multimodal reading (maps, charts, scanned pages)
  const canInline =
    (doc.meta.format === "image" || doc.meta.format === "pdf") &&
    doc.buffer.length <= MAX_INLINE_FILE_BYTES &&
    doc.needsMultimodalOcr;

  if (canInline) {
    const blockType = doc.meta.format === "image" ? "image" : "document";
    const base64Data = doc.buffer.toString("base64");
    const extraTextHint =
      doc.fullText && doc.fullText.length > 100
        ? `\n\nVăn bản lớp chữ trích thêm từ PDF (tham khảo đối chiếu):\n${doc.fullText.slice(0, 12000)}`
        : "";

    const resp = await withRetry(() =>
      executeWithActiveProvider(
        {
          systemInstruction,
          prompt: `Hãy đọc kỹ tài liệu "${doc.meta.name}" (bao gồm văn bản, bảng biểu, bản đồ, chú thích, biểu đồ, số liệu) và trích xuất toàn bộ dữ liệu chính xác theo lược đồ JSON.${extraTextHint}`,
          inlineAttachments: [
            {
              type: blockType,
              mimeType: doc.meta.mimeType,
              dataBase64: base64Data,
            },
          ],
          jsonSchema: schema,
          expectJson: true,
          thinkingLevel: "medium",
        },
        {
          action: "analyze_document",
          accountEmail,
          documentsProcessed: 1,
        }
      )
    );

    const parsed = safeParseJson<RawFactResp>(resp.text, { facts: [] });
    if (parsed.ocrSummary) ocrCombined = parsed.ocrSummary;
    for (const f of parsed.facts ?? []) {
      results.push({
        ...f,
        id: `${doc.meta.id}-f${results.length + 1}`,
        sourceFile: doc.meta.name,
      });
    }
    return { facts: results, ocrText: ocrCombined || undefined };
  }

  // Case B: Text / DOCX / Text-dense PDF -> process in chunks
  const paragraphs = doc.paragraphs.length
    ? doc.paragraphs
    : [{ nodeId: "txt", xmlPart: "text", locationLabel: "Toàn văn", sectionHeading: "Nội dung", isHeading: false, text: doc.fullText }];
  const chunks = chunkParagraphs(paragraphs, 16000, 70);

  for (let i = 0; i < chunks.length; i++) {
    const chunkText = chunks[i]
      .map((p) => `[${p.locationLabel}] ${p.text}`)
      .join("\n");

    const resp = await withRetry(() =>
      executeWithActiveProvider(
        {
          systemInstruction,
          prompt: `Tài liệu nguồn: "${doc.meta.name}" (Phần ${i + 1}/${chunks.length})\n\nNội dung:\n${chunkText}\n\nHãy trích xuất toàn bộ thông tin địa giới hành chính, địa danh, số liệu thống kê, đơn vị, mốc thời gian và kiến thức chuyên môn có trong phần tài liệu này.`,
          jsonSchema: schema,
          expectJson: true,
          thinkingLevel: "medium",
        },
        {
          action: "analyze_document",
          accountEmail,
          documentsProcessed: i === 0 ? 1 : 0,
        }
      )
    );

    const parsed = safeParseJson<RawFactResp>(resp.text, { facts: [] });
    for (const f of parsed.facts ?? []) {
      results.push({
        ...f,
        id: `${doc.meta.id}-f${results.length + 1}`,
        sourceFile: doc.meta.name,
      });
    }
  }

  return { facts: results };
}

/**
 * Steps 1, 3, 4: Cross-reference each chunk of a lesson plan against extracted textbook & admin facts.
 */
async function compareLessonChunk(
  lesson: StoredDocument,
  chunk: DocumentParagraphNode[],
  facts: ExtractedFact[],
  referenceRawExcerpt: string,
  accountEmail?: string
): Promise<ComparisonItem[]> {
  const systemInstruction = `Bạn là chuyên gia kiểm định và cập nhật giáo án phổ thông Việt Nam.
MỤC TIÊU TỐI THƯỢNG:
GIỮ NGUYÊN CẤU TRÚC GIÁO ÁN CŨ. CHỈ ĐỀ XUẤT CẬP NHẬT NHỮNG ĐOẠN/CỤM TỪ/SỐ LIỆU THỰC SỰ THAY ĐỔI DỰA TRÊN TÀI LIỆU NGUỒN ĐÃ TẢI LÊN.

NGUYÊN TẮC BẮT BUỘC:
1. Không thay đổi tên bài, thứ tự mục, cấu trúc hoạt động dạy học, số lượng hoạt động, bảng biểu, phương pháp dạy học, phân phối thời lượng.
2. Không tự ý viết lại, rút gọn, hoặc bổ sung nội dung không có căn cứ.
3. Khi cập nhật số liệu: phải lấy ĐÚNG số liệu từ danh mục căn cứ được cung cấp, giữ nguyên đơn vị tính và mốc thời gian, không tự làm tròn, không tự tính toán lại, KHÔNG LẤY TỪ TRÍ NHỚ CỦA AI.
4. Nếu trong giáo án có địa danh, đơn vị hành chính, số liệu hoặc kiến thức cần kiểm tra nhưng KHÔNG tìm thấy căn cứ rõ ràng trong tài liệu nguồn đã tải lên: giữ nguyên nội dung cũ (newSnippet = oldSnippet) và đánh dấu status = "unverified", changeType = "Chưa đủ căn cứ".
5. Không tự động thay thế số liệu chỉ vì có vẻ cũ — chỉ thay khi có căn cứ đối chiếu rõ ràng trong nguồn.
6. Phân biệt rõ 4 loại thay đổi:
   - "Thay đổi địa giới hành chính"
   - "Thay đổi tên gọi đơn vị hành chính"
   - "Thay đổi số liệu thống kê"
   - "Thay đổi kiến thức chuyên môn"
7. Với trường oldSnippet: PHẢI TRÍCH NGUYÊN VĂN 100% một cụm từ/câu/số liệu tồn tại chính xác trong đoạn văn của giáo án (đúng dấu tiếng Việt, dấu cách, chữ hoa/thường) để phần mềm có thể thay thế đúng vị trí mà không làm hỏng định dạng Word.
8. Hãy liệt kê cả những vị trí giữ nguyên quan trọng (chứa địa danh/số liệu đã kiểm tra khớp hoàn toàn với nguồn) với status = "unchanged" để giáo viên biết vị trí đó đã được rà soát.`;

  const factsText = facts
    .slice(0, 180)
    .map(
      (f, i) =>
        `[F${i + 1}] (${f.category}) ${f.subject}: ${f.factValue}${f.unit ? ` ${f.unit}` : ""}${
          f.timePeriod ? ` (${f.timePeriod})` : ""
        }${f.oldEquivalentHint ? ` | Trước đây: ${f.oldEquivalentHint}` : ""} — Nguồn: ${
          f.sourceFile
        }, ${f.sourceLocation}. Trích: "${f.verbatimQuote}"`
    )
    .join("\n");

  const lessonBlock = chunk
    .map((p) => `nodeId="${p.nodeId}" | Vị trí: ${p.locationLabel}\nNội dung: ${p.text}`)
    .join("\n\n---\n\n");

  const schema = {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            nodeId: {
              type: "string",
              description: "Chính xác giá trị nodeId của đoạn văn trong giáo án.",
            },
            oldSnippet: {
              type: "string",
              description:
                "Cụm từ/số liệu/địa danh NGUYÊN VĂN xuất hiện trong đoạn văn giáo án cần thay đổi hoặc kiểm tra.",
            },
            newSnippet: {
              type: "string",
              description:
                "Nội dung thay thế chính xác theo tài liệu nguồn. Nếu unverified hoặc unchanged thì đặt bằng oldSnippet.",
            },
            sourceFile: {
              type: "string",
              description: "Tên tệp sách giáo khoa / văn bản căn cứ (nếu có).",
            },
            sourceLocation: {
              type: "string",
              description: "Số trang, tên bài, tên bảng/biểu đồ trong tài liệu nguồn.",
            },
            sourceQuote: {
              type: "string",
              description: "Đoạn trích nguyên văn từ tài liệu nguồn làm bằng chứng.",
            },
            changeType: {
              type: "string",
              enum: [
                "Thay đổi địa giới hành chính",
                "Thay đổi tên gọi đơn vị hành chính",
                "Thay đổi số liệu thống kê",
                "Thay đổi kiến thức chuyên môn",
                "Chưa đủ căn cứ",
                "Không thay đổi",
              ],
            },
            status: {
              type: "string",
              enum: ["updated", "replace_suggested", "unverified", "unchanged"],
            },
            reason: {
              type: "string",
              description: "Giải thích ngắn gọn căn cứ cập nhật hoặc lý do chưa đủ căn cứ.",
            },
          },
          required: [
            "nodeId",
            "oldSnippet",
            "newSnippet",
            "changeType",
            "status",
            "reason",
          ],
        },
      },
    },
    required: ["items"],
  };

  const resp = await withRetry(() =>
    executeWithActiveProvider(
      {
        systemInstruction,
        prompt: `=== DỮ LIỆU CĂN CỨ TỪ SÁCH GIÁO KHOA MỚI & TÀI LIỆU ĐỊA GIỚI ===
${factsText || "(Chưa trích xuất được sự kiện có cấu trúc — chỉ đối chiếu với trích đoạn nguồn bên dưới)"}

=== TRÍCH ĐOẠN VĂN BẢN GỐC CỦA TÀI LIỆU NGUỒN (ĐỐI CHIẾU BỔ SUNG) ===
${referenceRawExcerpt.slice(0, 20000)}

=== PHẦN GIÁO ÁN CŨ CẦN RÀ SOÁT (${lesson.meta.name}) ===
${lessonBlock}

Hãy rà soát từng đoạn văn giáo án trên, đối chiếu chính xác với căn cứ tài liệu nguồn và trả về kết quả đối chiếu theo JSON schema. Chỉ trả về những mục chứa thông tin địa giới, địa danh, đơn vị hành chính, số liệu thống kê, công trình, cơ quan, hoặc kiến thức chuyên môn cần cập nhật / cần xác minh / đã kiểm tra khớp.`,
        jsonSchema: schema,
        expectJson: true,
        thinkingLevel: "medium",
      },
      {
        action: "compare_documents",
        accountEmail,
        documentsProcessed: 0,
      }
    )
  );

  type RawCompareResp = {
    items: Array<{
      nodeId: string;
      oldSnippet: string;
      newSnippet: string;
      sourceFile?: string;
      sourceLocation?: string;
      sourceQuote?: string;
      changeType: ChangeType;
      status: ChangeStatus;
      reason: string;
    }>;
  };

  const parsed = safeParseJson<RawCompareResp>(resp.text, { items: [] });
  const nodeLookup = new Map(chunk.map((p) => [p.nodeId, p]));
  const items: ComparisonItem[] = [];

  for (const raw of parsed.items ?? []) {
    const pNode = nodeLookup.get(raw.nodeId);
    if (!pNode) continue;

    let exactOld = raw.oldSnippet?.trim() ?? "";
    if (!exactOld) continue;

    let verifiedInParagraph = pNode.text.includes(exactOld);
    if (!verifiedInParagraph) {
      // Try exact match without surrounding quotes/punctuation Gemini might add
      const stripped = exactOld.replace(/^["'“”]+|["'“”]+$/g, "").trim();
      if (stripped && pNode.text.includes(stripped)) {
        exactOld = stripped;
        verifiedInParagraph = true;
      }
    }

    // Never allow auto-applying hallucinated snippets missing from original paragraph
    let finalStatus: ChangeStatus = raw.status;
    let finalChangeType: ChangeType = raw.changeType;
    let finalReason = raw.reason;
    let finalNew = raw.newSnippet?.trim() || exactOld;

    if (finalStatus === "updated" || finalStatus === "replace_suggested") {
      if (!verifiedInParagraph) {
        finalStatus = "unverified";
        finalChangeType = "Chưa đủ căn cứ";
        finalReason = `${raw.reason} (Cần giáo viên kiểm tra thủ công: cụm từ gốc chưa khớp nguyên văn trong đoạn.)`;
        finalNew = exactOld;
      } else if (!raw.sourceFile && !raw.sourceQuote && facts.length > 0) {
        finalStatus = "unverified";
        finalChangeType = "Chưa đủ căn cứ";
        finalReason = `CHƯA CÓ CĂN CỨ CẬP NHẬT — Thiếu trích dẫn nguồn cụ thể. ${raw.reason}`;
        finalNew = exactOld;
      } else if (finalNew === exactOld) {
        finalStatus = "unchanged";
        finalChangeType = "Không thay đổi";
      }
    } else if (finalStatus === "unverified") {
      finalNew = exactOld;
      finalChangeType = "Chưa đủ căn cứ";
    } else {
      finalNew = exactOld;
      finalChangeType = "Không thay đổi";
    }

    items.push({
      id: `${lesson.meta.id}-c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      index: 0,
      lessonId: lesson.meta.id,
      lessonName: lesson.meta.name,
      nodeId: pNode.nodeId,
      xmlPart: pNode.xmlPart,
      locationLabel: pNode.locationLabel,
      oldSnippet: exactOld,
      fullOriginalParagraph: pNode.text,
      newSnippet: finalNew,
      sourceFile: raw.sourceFile || "",
      sourceLocation: raw.sourceLocation || "",
      sourceQuote: raw.sourceQuote || "",
      changeType: finalChangeType,
      status: finalStatus,
      reason: finalReason,
      // Default to pending for suggestions/updates so teacher ALWAYS verifies before final export!
      decision: finalStatus === "unchanged" ? "accepted" : "pending",
      verifiedInParagraph,
    });
  }

  return items;
}

/**
 * Step 6: Mandatory 3-Pass Accuracy Verification over the post-update lesson plan state.
 */
export async function runThreePassVerification(
  lessons: StoredDocument[],
  comparisons: ComparisonItem[],
  facts: ExtractedFact[],
  useAiConsistencyPass = true
): Promise<VerificationSummary> {
  // Build virtual updated text per lesson node (applying only teacher-approved/edited changes)
  const effectiveChangesByNode = new Map<string, ComparisonItem[]>();
  for (const c of comparisons) {
    if (
      (c.decision === "accepted" || c.decision === "edited") &&
      (c.status === "updated" || c.status === "replace_suggested")
    ) {
      const key = `${c.lessonId}::${c.nodeId}`;
      const list = effectiveChangesByNode.get(key) ?? [];
      list.push(c);
      effectiveChangesByNode.set(key, list);
    }
  }

  const getUpdatedParagraphText = (lessonId: string, p: DocumentParagraphNode): string => {
    let text = p.text;
    const items = effectiveChangesByNode.get(`${lessonId}::${p.nodeId}`) ?? [];
    for (const item of items) {
      const next = (item.teacherEditedSnippet ?? item.newSnippet).trim();
      if (item.oldSnippet && next && text.includes(item.oldSnippet)) {
        text = text.replace(item.oldSnippet, next);
      }
    }
    return text;
  };

  // PASS 1: Remaining old place names & administrative units
  const pass1Findings: VerificationPassFinding[] = [];
  const oldAdminTerms = new Map<string, { replacement: string; source: string }>();

  for (const c of comparisons) {
    if (
      (c.changeType === "Thay đổi địa giới hành chính" ||
        c.changeType === "Thay đổi tên gọi đơn vị hành chính") &&
      (c.status === "updated" || c.status === "replace_suggested") &&
      c.oldSnippet.trim().length >= 3 &&
      c.oldSnippet.trim() !== (c.teacherEditedSnippet ?? c.newSnippet).trim()
    ) {
      oldAdminTerms.set(c.oldSnippet.trim(), {
        replacement: (c.teacherEditedSnippet ?? c.newSnippet).trim(),
        source: `${c.sourceFile}${c.sourceLocation ? ` (${c.sourceLocation})` : ""}`,
      });
    }
  }
  for (const f of facts) {
    if (
      f.oldEquivalentHint &&
      f.oldEquivalentHint.trim().length >= 3 &&
      (f.category === "Tỉnh/Thành phố" ||
        f.category === "Xã/Phường/ĐVHC" ||
        f.category === "Vùng kinh tế/địa lí" ||
        f.category === "Địa danh/Công trình/Cơ quan")
    ) {
      oldAdminTerms.set(f.oldEquivalentHint.trim(), {
        replacement: f.factValue,
        source: `${f.sourceFile}${f.sourceLocation ? ` (${f.sourceLocation})` : ""}`,
      });
    }
  }

  let totalLocationsChecked = 0;
  for (const lesson of lessons) {
    for (const p of lesson.paragraphs) {
      totalLocationsChecked++;
      const updatedText = getUpdatedParagraphText(lesson.meta.id, p);
      const updatedNorm = normalizeForVerification(updatedText);
      for (const [oldTerm, info] of oldAdminTerms.entries()) {
        const oldNorm = normalizeForVerification(oldTerm);
        if (oldNorm.length >= 3 && updatedNorm.includes(oldNorm)) {
          // Skip if replacement itself contains oldTerm as substring (e.g. "Huế" inside "Thành phố Huế")
          if (normalizeForVerification(info.replacement).includes(oldNorm)) continue;
          pass1Findings.push({
            pass: 1,
            lessonId: lesson.meta.id,
            lessonName: lesson.meta.name,
            locationLabel: p.locationLabel,
            severity: "error",
            snippet: oldTerm,
            message: `Còn tồn tại địa danh/đơn vị hành chính cũ "${oldTerm}" trong giáo án sau cập nhật.`,
            suggestion: `Kiểm tra và thay bằng "${info.replacement}" (căn cứ: ${info.source}).`,
          });
        }
      }
    }
  }

  // PASS 2: Remaining outdated statistics identified for replacement
  const pass2Findings: VerificationPassFinding[] = [];
  const oldStatTerms = new Map<string, { replacement: string; source: string }>();
  for (const c of comparisons) {
    if (
      c.changeType === "Thay đổi số liệu thống kê" &&
      (c.status === "updated" || c.status === "replace_suggested") &&
      c.oldSnippet.trim().length >= 2 &&
      c.oldSnippet.trim() !== (c.teacherEditedSnippet ?? c.newSnippet).trim()
    ) {
      oldStatTerms.set(c.oldSnippet.trim(), {
        replacement: (c.teacherEditedSnippet ?? c.newSnippet).trim(),
        source: `${c.sourceFile}${c.sourceLocation ? ` (${c.sourceLocation})` : ""}`,
      });
    }
  }

  let pass2CheckedCount = 0;
  for (const lesson of lessons) {
    for (const p of lesson.paragraphs) {
      pass2CheckedCount++;
      const updatedText = getUpdatedParagraphText(lesson.meta.id, p);
      const updatedNorm = normalizeForVerification(updatedText);
      for (const [oldStat, info] of oldStatTerms.entries()) {
        const statNorm = normalizeForVerification(oldStat);
        if (
          statNorm.length >= 2 &&
          updatedNorm.includes(statNorm) &&
          !normalizeForVerification(info.replacement).includes(statNorm)
        ) {
          pass2Findings.push({
            pass: 2,
            lessonId: lesson.meta.id,
            lessonName: lesson.meta.name,
            locationLabel: p.locationLabel,
            severity: "warning",
            snippet: oldStat,
            message: `Số liệu cũ "${oldStat}" vẫn còn xuất hiện ở vị trí này.`,
            suggestion: `Đối chiếu lại có cần đồng bộ thành "${info.replacement}" hay không (${info.source}).`,
          });
        }
      }
    }
  }

  // PASS 3: Consistency check across lesson body, tables, examples, questions, and objectives
  const pass3Findings: VerificationPassFinding[] = [];
  const unverifiedItems = comparisons.filter((c) => c.status === "unverified");
  for (const u of unverifiedItems) {
    pass3Findings.push({
      pass: 3,
      lessonId: u.lessonId,
      lessonName: u.lessonName,
      locationLabel: u.locationLabel,
      severity: "warning",
      snippet: u.oldSnippet,
      message: `CHƯA CÓ CĂN CỨ CẬP NHẬT: "${u.oldSnippet}" — cần giáo viên đối chiếu thêm.`,
      suggestion: u.reason,
    });
  }

  const pendingItems = comparisons.filter(
    (c) =>
      c.decision === "pending" &&
      (c.status === "updated" || c.status === "replace_suggested")
  );
  for (const pItem of pendingItems) {
    pass3Findings.push({
      pass: 3,
      lessonId: pItem.lessonId,
      lessonName: pItem.lessonName,
      locationLabel: pItem.locationLabel,
      severity: "info",
      snippet: pItem.oldSnippet,
      message: `Mục đề xuất thay đổi chưa được giáo viên xác nhận ("${pItem.oldSnippet}" → "${pItem.newSnippet}").`,
      suggestion: "Mở bảng đối chiếu để Chấp nhận, Sửa hoặc Từ chối trước khi xuất bản hoàn chỉnh.",
    });
  }

  // Optional live AI Pass 3 semantic consistency audit via active provider adapter
  if (useAiConsistencyPass && hasConfiguredProvider() && comparisons.length > 0 && lessons.length > 0) {
    try {
      const postUpdateSample = lessons
        .map((lesson) => {
          const updatedLines = lesson.paragraphs
            .slice(0, 60)
            .map((p) => `[${p.locationLabel}] ${getUpdatedParagraphText(lesson.meta.id, p)}`)
            .join("\n");
          return `=== GIÁO ÁN: ${lesson.meta.name} ===\n${updatedLines}`;
        })
        .join("\n\n")
        .slice(0, 18000);

      const consistencySchema = {
        type: "object",
        properties: {
          findings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                lessonName: { type: "string" },
                locationLabel: { type: "string" },
                severity: { type: "string", enum: ["warning", "error", "info"] },
                snippet: { type: "string" },
                message: { type: "string" },
                suggestion: { type: "string" },
              },
              required: ["locationLabel", "severity", "snippet", "message", "suggestion"],
            },
          },
        },
        required: ["findings"],
      };

      const resp = await executeWithActiveProvider(
        {
          systemInstruction:
            "Bạn là chuyên gia kiểm định giáo án Việt Nam thực hiện Lượt 3: kiểm tra tính nhất quán giữa phần yêu cầu cần đạt, nội dung bài học, bảng biểu, ví dụ và câu hỏi trong giáo án SAU khi đã áp dụng các cập nhật. Chỉ báo cáo mâu thuẫn có thật (nếu không có mâu thuẫn thì trả về mảng rỗng).",
          prompt: postUpdateSample,
          jsonSchema: consistencySchema,
          expectJson: true,
          thinkingLevel: "low",
        },
        {
          action: "verify_content",
          documentsProcessed: 0,
        }
      );

      const parsed = safeParseJson<{
        findings: Array<{
          lessonName?: string;
          locationLabel: string;
          severity: "warning" | "error" | "info";
          snippet: string;
          message: string;
          suggestion: string;
        }>;
      }>(resp.text, { findings: [] });

      for (const f of parsed.findings ?? []) {
        pass3Findings.push({
          pass: 3,
          lessonId: lessons[0]?.meta.id || "",
          lessonName: f.lessonName || lessons[0]?.meta.name || "",
          locationLabel: f.locationLabel,
          severity: f.severity,
          snippet: f.snippet,
          message: f.message,
          suggestion: f.suggestion,
        });
      }
    } catch {
      // Non-fatal: deterministic checks still completed above
    }
  }

  const totalNeedsUpdate = comparisons.filter(
    (c) => c.status === "updated" || c.status === "replace_suggested"
  ).length;
  const totalUpdated = comparisons.filter(
    (c) =>
      (c.status === "updated" || c.status === "replace_suggested") &&
      (c.decision === "accepted" || c.decision === "edited")
  ).length;
  const totalUnchanged = comparisons.filter((c) => c.status === "unchanged").length;
  const totalUnverified = unverifiedItems.length;
  const totalPendingReview = pendingItems.length;

  const hasBlockers =
    totalUnverified > 0 ||
    totalPendingReview > 0 ||
    pass1Findings.length > 0 ||
    pass2Findings.length > 0;

  let completionBlockReason: string | undefined;
  if (hasBlockers) {
    const reasons: string[] = [];
    if (totalPendingReview > 0)
      reasons.push(`${totalPendingReview} mục thay đổi chưa được giáo viên xác nhận`);
    if (totalUnverified > 0)
      reasons.push(`${totalUnverified} mục chưa đủ căn cứ cần giáo viên xác minh`);
    if (pass1Findings.length > 0)
      reasons.push(`${pass1Findings.length} cảnh báo địa danh/ĐVHC cũ còn sót (Lượt 1)`);
    if (pass2Findings.length > 0)
      reasons.push(`${pass2Findings.length} cảnh báo số liệu cũ còn sót (Lượt 2)`);
    completionBlockReason = reasons.join(" · ");
  }

  return {
    pass1Title: "Lượt 1: Kiểm tra tên địa danh & đơn vị hành chính cũ còn tồn tại",
    pass1Status: pass1Findings.length === 0 ? "passed" : "issues",
    pass1CheckedCount: totalLocationsChecked,
    pass1Findings,

    pass2Title: "Lượt 2: Kiểm tra số liệu cũ đã xác định cần thay thế",
    pass2Status: pass2Findings.length === 0 ? "passed" : "warning",
    pass2CheckedCount,
    pass2Findings,

    pass3Title: "Lượt 3: Kiểm tra tính nhất quán bài học, bảng biểu, ví dụ và câu hỏi",
    pass3Status:
      pass3Findings.some((f) => f.severity === "error")
        ? "issues"
        : pass3Findings.length > 0
          ? "warning"
          : "passed",
    pass3CheckedCount: totalLocationsChecked,
    pass3Findings,

    totalLocationsChecked,
    totalNeedsUpdate,
    totalUpdated,
    totalUnchanged,
    totalUnverified,
    totalPendingReview,
    isFullyVerified: !hasBlockers,
    completionBlockReason,
    verifiedAt: new Date().toISOString(),
  };
}

/**
 * Orchestrate full Steps 1–6 + 3-pass verification pipeline with live SSE progress updates.
 */
export async function runFullDocumentAnalysis(
  _sessionId: string,
  lessons: StoredDocument[],
  references: StoredDocument[],
  emit: (event: AnalysisProgressEvent) => void,
  accountEmail?: string
): Promise<{
  extractedFacts: ExtractedFact[];
  comparisons: ComparisonItem[];
  verification: VerificationSummary;
  warnings: string[];
}> {
  if (lessons.length === 0) {
    throw new Error("Vui lòng tải lên ít nhất một giáo án cũ trước khi nghiên cứu.");
  }
  if (references.length === 0) {
    throw new Error(
      "Vui lòng tải lên ít nhất một sách giáo khoa mới hoặc tài liệu địa giới hành chính làm căn cứ."
    );
  }
  if (getGatewaySettings().disconnected) {
    throw new Error(
      "Kết nối máy chủ AI đang ở trạng thái NGẮT KẾT NỐI. Vui lòng kết nối lại trong mục Cài đặt hệ thống."
    );
  }
  if (!hasConfiguredProvider()) {
    throw new Error(
      "Chưa cấu hình API Key trên máy chủ. Vui lòng mở mục Cài đặt hệ thống → Kết nối máy chủ và API để thiết lập."
    );
  }

  const warnings: string[] = [];

  try {
    // STEP 1: Verify structure of all uploaded lesson plans
    emit({
      type: "progress",
      step: 1,
      totalSteps: 6,
      stageLabel: "Bước 1/6 · Đọc toàn bộ giáo án cũ",
      detail: `Đang phân tích cấu trúc, tiêu đề, bảng biểu của ${lessons.length} giáo án cũ...`,
      percent: 10,
    });

    const totalLessonParagraphs = lessons.reduce((acc, l) => acc + l.paragraphs.length, 0);
    if (totalLessonParagraphs === 0) {
      // Attempt Gemini OCR for image/scanned lesson plan if possible
      for (const lesson of lessons) {
        if (
          (lesson.meta.format === "image" || lesson.meta.format === "pdf") &&
          lesson.buffer.length <= MAX_INLINE_FILE_BYTES
        ) {
          const ocrResp = await withRetry(() =>
            executeWithActiveProvider(
              {
                prompt:
                  "Hãy chép lại NGUYÊN VĂN toàn bộ văn bản, tiêu đề và bảng biểu trong giáo án này theo đúng thứ tự dòng.",
                inlineAttachments: [
                  {
                    type: lesson.meta.format === "image" ? "image" : "document",
                    mimeType: lesson.meta.mimeType,
                    dataBase64: lesson.buffer.toString("base64"),
                  },
                ],
                thinkingLevel: "medium",
              },
              {
                action: "analyze_document",
                accountEmail,
                documentsProcessed: 1,
              }
            )
          );
          const text = ocrResp.text || "";
          lesson.fullText = text;
          lesson.paragraphs = text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .map((line, i) => ({
              nodeId: `ocr-p${i}`,
              xmlPart: "ocr",
              locationLabel: `OCR · Đoạn ${i + 1}`,
              sectionHeading: "Nội dung OCR",
              isHeading: false,
              text: line,
            }));
          lesson.meta.paragraphCount = lesson.paragraphs.length;
          lesson.meta.ocrUsed = true;
        }
      }
    }

    // STEP 2: Extract facts from all textbooks & administrative boundary documents
    emit({
      type: "progress",
      step: 2,
      totalSteps: 6,
      stageLabel: "Bước 2/6 · Đọc sách giáo khoa & tài liệu địa giới",
      detail: `Đang trích xuất địa danh, đơn vị hành chính, số liệu, đơn vị tính từ ${references.length} tài liệu nguồn...`,
      percent: 25,
    });

    const extractedFacts: ExtractedFact[] = [];
    const referenceRawParts: string[] = [];

    for (let i = 0; i < references.length; i++) {
      const ref = references[i];
      emit({
        type: "progress",
        step: 2,
        totalSteps: 6,
        stageLabel: "Bước 2/6 · Đọc sách giáo khoa & tài liệu địa giới",
        detail: `Đang đọc tài liệu ${i + 1}/${references.length}: ${ref.meta.name}${
          ref.needsMultimodalOcr ? " (chế độ đọc văn bản, bảng & bản đồ bằng Gemini OCR)" : ""
        }`,
        percent: 25 + Math.round(((i + 0.5) / references.length) * 25),
      });

      const { facts, ocrText } = await extractFactsFromReference(ref, accountEmail);
      extractedFacts.push(...facts);
      if (ocrText) {
        ref.meta.extractedPreview = ocrText.slice(0, 320);
        ref.fullText = `${ref.fullText}\n${ocrText}`.trim();
      }
      if (ref.fullText) {
        referenceRawParts.push(`--- NGUỒN: ${ref.meta.name} ---\n${ref.fullText.slice(0, 10000)}`);
      }
      if (facts.length === 0) {
        warnings.push(
          `Không trích xuất được dữ liệu định lượng/địa giới rõ ràng từ "${ref.meta.name}". Vui lòng kiểm tra chất lượng tệp.`
        );
      }
    }

    const referenceRawExcerpt = referenceRawParts.join("\n\n");

    // STEP 3 & 4: Cross-reference every lesson plan chunk
    emit({
      type: "progress",
      step: 3,
      totalSteps: 6,
      stageLabel: "Bước 3/6 · Đối chiếu từng nội dung giáo án cũ",
      detail: `Đã trích xuất ${extractedFacts.length} dữ liệu căn cứ. Bắt đầu đối chiếu từng đoạn văn và bảng biểu...`,
      percent: 55,
    });

    const allComparisons: ComparisonItem[] = [];
    const sortedLessons = [...lessons].sort((a, b) => a.meta.orderIndex - b.meta.orderIndex);
    const totalChunks = sortedLessons.reduce(
      (acc, l) => acc + Math.max(1, chunkParagraphs(l.paragraphs, 14000, 45).length),
      0
    );
    let processedChunks = 0;

    for (const lesson of sortedLessons) {
      const chunks = chunkParagraphs(lesson.paragraphs, 14000, 45);
      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        emit({
          type: "progress",
          step: cIdx === 0 ? 3 : 4,
          totalSteps: 6,
          stageLabel:
            processedChunks < totalChunks / 2
              ? "Bước 3/6 · Đối chiếu từng nội dung giáo án cũ"
              : "Bước 4/6 · Phân loại nội dung cập nhật & chưa đủ căn cứ",
          detail: `Đang đối chiếu "${lesson.meta.name}" (phần ${cIdx + 1}/${chunks.length})...`,
          percent: 55 + Math.round((processedChunks / Math.max(1, totalChunks)) * 27),
        });

        const items = await compareLessonChunk(
          lesson,
          chunks[cIdx],
          extractedFacts,
          referenceRawExcerpt,
          accountEmail
        );
        allComparisons.push(...items);
        processedChunks++;
      }
    }

    // Deduplicate identical (lessonId, nodeId, oldSnippet) entries preserving most actionable status
    const dedupMap = new Map<string, ComparisonItem>();
    const priority: Record<ChangeStatus, number> = {
      updated: 4,
      replace_suggested: 3,
      unverified: 2,
      unchanged: 1,
    };
    for (const item of allComparisons) {
      const key = `${item.lessonId}::${item.nodeId}::${item.oldSnippet}`;
      const existing = dedupMap.get(key);
      if (!existing || priority[item.status] > priority[existing.status]) {
        dedupMap.set(key, item);
      }
    }
    const comparisons = Array.from(dedupMap.values()).map((item, idx) => ({
      ...item,
      index: idx + 1,
    }));

    // STEP 5: Prepare in-place patch mapping
    emit({
      type: "progress",
      step: 5,
      totalSteps: 6,
      stageLabel: "Bước 5/6 · Chuẩn bị cập nhật đúng vị trí trong giáo án",
      detail: `Đã định vị ${comparisons.filter((c) => c.verifiedInParagraph).length} cụm từ khớp nguyên văn trong XML gốc để sẵn sàng cập nhật khi giáo viên xác nhận.`,
      percent: 88,
    });

    // STEP 6: 3-pass verification
    emit({
      type: "progress",
      step: 6,
      totalSteps: 6,
      stageLabel: "Bước 6/6 · Kiểm tra độ chính xác 3 lượt",
      detail: "Đang chạy Lượt 1 (địa danh cũ), Lượt 2 (số liệu cũ) và Lượt 3 (tính nhất quán)...",
      percent: 94,
    });

    const verification = await runThreePassVerification(
      sortedLessons,
      comparisons,
      extractedFacts,
      true
    );

    return {
      extractedFacts,
      comparisons,
      verification,
      warnings,
    };
  } catch (err) {
    throw new Error(formatAiError(err));
  }
}

/**
 * Normalize Vietnamese whitespace, punctuation, and smart quotes for robust verbatim verification.
 */
function normalizeForVerification(input: string): string {
  return input
    .toLowerCase()
    .replace(/[“”„‟"']/g, "")
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Build a deduplicated set of known outdated administrative terms and statistics
 * already identified across the session so rewritten text is guaranteed not to reintroduce them.
 */
export function collectKnownOldTerms(
  comparisons: ComparisonItem[],
  facts: ExtractedFact[],
  excludeSnippet?: string
): Array<{ term: string; replacement: string; source: string }> {
  const map = new Map<string, { term: string; replacement: string; source: string }>();
  const excludeNorm = excludeSnippet ? normalizeForVerification(excludeSnippet) : "";

  for (const c of comparisons) {
    if (
      (c.status === "updated" || c.status === "replace_suggested") &&
      c.oldSnippet.trim().length >= 3
    ) {
      const replacement = (c.teacherEditedSnippet ?? c.newSnippet).trim();
      const term = c.oldSnippet.trim();
      if (replacement === term) continue;
      if (replacement.toLowerCase().includes(term.toLowerCase())) continue;
      if (excludeNorm && normalizeForVerification(term) === excludeNorm) continue;
      map.set(term.toLowerCase(), {
        term,
        replacement,
        source: `${c.sourceFile}${c.sourceLocation ? ` (${c.sourceLocation})` : ""}`,
      });
    }
  }

  for (const f of facts) {
    if (f.oldEquivalentHint && f.oldEquivalentHint.trim().length >= 3) {
      const term = f.oldEquivalentHint.trim();
      if (f.factValue.toLowerCase().includes(term.toLowerCase())) continue;
      if (excludeNorm && normalizeForVerification(term) === excludeNorm) continue;
      if (!map.has(term.toLowerCase())) {
        map.set(term.toLowerCase(), {
          term,
          replacement: f.factValue,
          source: `${f.sourceFile}${f.sourceLocation ? ` (${f.sourceLocation})` : ""}`,
        });
      }
    }
  }

  return Array.from(map.values());
}

/**
 * Verify whether a quoted evidence string actually appears inside uploaded references or supplementary text.
 */
function verifyQuoteAgainstSources(
  quote: string,
  references: StoredDocument[],
  supplementaryNote?: string
): boolean {
  const cleanQuote = normalizeForVerification(quote);
  if (cleanQuote.length < 6) return false;

  const corpusParts = references.map((r) => normalizeForVerification(r.fullText || ""));
  if (supplementaryNote) {
    corpusParts.push(normalizeForVerification(supplementaryNote));
  }
  const fullCorpus = corpusParts.join(" \n ");
  if (fullCorpus.includes(cleanQuote)) return true;

  // Fallback token overlap check (>= 78% of significant words appear in order/window) for OCR/PDF line breaks
  const quoteTokens = cleanQuote.split(" ").filter((t) => t.length >= 2);
  if (quoteTokens.length >= 4) {
    const matched = quoteTokens.filter((tok) => fullCorpus.includes(tok)).length;
    if (matched / quoteTokens.length >= 0.8) {
      return true;
    }
  }

  return false;
}

/**
 * Stage A + B + C: Strictly grounded AI rewrite of an unverified comparison item
 * using ALL uploaded SGK/admin documents (plus optional teacher-provided official excerpt).
 * Includes automatic quote verification, residual old-data scanning, and second-pass consistency audit.
 */
export async function rewriteUnverifiedItemWithSgk(
  item: ComparisonItem,
  references: StoredDocument[],
  extractedFacts: ExtractedFact[],
  allComparisons: ComparisonItem[],
  supplementaryNote?: string,
  accountEmail?: string
): Promise<ComparisonItem> {
  if (!hasConfiguredProvider()) {
    throw new Error(
      "Chưa cấu hình API Key hoặc máy chủ AI đang ngắt kết nối. Vui lòng thiết lập trong Cài đặt hệ thống."
    );
  }
  const nowIso = new Date().toISOString();
  const cleanNote = (supplementaryNote ?? "").trim();

  // Build deep context from ALL uploaded reference documents (no small 7k truncation)
  const fullRefBlocks = references
    .map((ref, idx) => {
      const content = (ref.fullText || "").trim();
      if (!content) {
        return `[Tài liệu ${idx + 1}: ${ref.meta.name} (${ref.meta.format.toUpperCase()}) — dạng hình ảnh/scan, xem phần đính kèm hoặc dữ liệu trích xuất]`;
      }
      return `=== TÀI LIỆU ${idx + 1}: ${ref.meta.name} ===\n${content.slice(0, 18000)}`;
    })
    .join("\n\n");

  const factsBlock = extractedFacts
    .map(
      (f, i) =>
        `[F${i + 1}] (${f.category}) ${f.subject}: ${f.factValue}${f.unit ? ` ${f.unit}` : ""}${
          f.timePeriod ? ` (${f.timePeriod})` : ""
        }${f.oldEquivalentHint ? ` | Trước đây: ${f.oldEquivalentHint}` : ""} — Nguồn: ${
          f.sourceFile
        }, ${f.sourceLocation}. Trích: "${f.verbatimQuote}"`
    )
    .join("\n");

  const knownOldTerms = collectKnownOldTerms(allComparisons, extractedFacts, item.oldSnippet);
  const oldTermsWarningBlock = knownOldTerms.length
    ? knownOldTerms
        .map((t) => `- CŨ: "${t.term}" → MỚI: "${t.replacement}" (${t.source})`)
        .join("\n")
    : "(Chưa ghi nhận từ khóa cũ khác trong cùng giáo án)";

  const rewriteSystemInstruction = `Bạn là chuyên gia thẩm định và biên tập giáo án phổ thông Việt Nam.
NHIỆM VỤ: Sửa chữa và viết lại MỘT nội dung đang bị đánh dấu "CHƯA CÓ CĂN CỨ CẬP NHẬT", dựa HOÀN TOÀN VÀO tài liệu sách giáo khoa / văn bản địa giới hành chính đã tải lên (và đoạn trích chính thức do giáo viên bổ sung nếu có).

QUY TẮC BẮT BUỘC CHỐNG BỊA ĐẶT VÀ CHỐNG DỮ LIỆU CŨ:
1. TUYỆT ĐỐI KHÔNG lấy số liệu, tên đơn vị hành chính hay kiến thức từ trí nhớ của AI.
2. Chỉ trả về outcome = "rewritten_verified" nếu tìm thấy bằng chứng rõ ràng, trực tiếp trong tài liệu SGK / văn bản tải lên hoặc đoạn trích giáo viên cung cấp.
3. Nếu trong toàn bộ tài liệu KHÔNG có bằng chứng cho nội dung này, BẮT BUỘC trả về outcome = "still_insufficient", giữ nguyên rewrittenSnippet = oldSnippet, và ghi rõ missingEvidenceHint (cần bổ sung trang nào, bảng nào, hoặc quyết định hành chính nào).
4. Khi viết lại (outcome = "rewritten_verified"):
   - Chỉ sửa phần nội dung cần cập nhật sao cho lắp vừa khít vào đoạn văn gốc trong giáo án Word, giữ nguyên giọng văn sư phạm, cấu trúc câu và độ dài gọn gàng.
   - Giữ NGUYÊN số liệu gốc, đơn vị tính, mốc thời gian từ SGK; không tự làm tròn, không tự tính toán lại.
   - TUYỆT ĐỐI không lặp lại bất kỳ địa danh/số liệu cũ nào trong danh sách cảnh báo dữ liệu cũ.
   - Trích NGUYÊN VĂN sourceQuote từ tài liệu nguồn và ghi rõ sourceFile + sourceLocation (số trang, tên bài, tên bảng/biểu đồ).`;

  const rewriteSchema = {
    type: "object",
    properties: {
      outcome: {
        type: "string",
        enum: ["rewritten_verified", "still_insufficient"],
      },
      rewrittenSnippet: {
        type: "string",
        description:
          "Nội dung đã viết lại để thay thế trực tiếp vào vị trí oldSnippet. Nếu still_insufficient thì trả về đúng oldSnippet.",
      },
      changeType: {
        type: "string",
        enum: [
          "Thay đổi địa giới hành chính",
          "Thay đổi tên gọi đơn vị hành chính",
          "Thay đổi số liệu thống kê",
          "Thay đổi kiến thức chuyên môn",
          "Chưa đủ căn cứ",
        ],
      },
      sourceFile: { type: "string" },
      sourceLocation: { type: "string" },
      sourceQuote: {
        type: "string",
        description: "Trích nguyên văn câu/dòng từ tài liệu nguồn chứng minh nội dung viết lại.",
      },
      reason: {
        type: "string",
        description: "Giải thích rõ cách viết lại theo SGK hoặc lý do vẫn chưa đủ căn cứ.",
      },
      missingEvidenceHint: {
        type: "string",
        description:
          "Nếu still_insufficient, hướng dẫn cụ thể giáo viên cần bổ sung trang sách/bảng số liệu/văn bản nào.",
      },
    },
    required: ["outcome", "rewrittenSnippet", "changeType", "reason"],
  };

  type RewriteResp = {
    outcome: "rewritten_verified" | "still_insufficient";
    rewrittenSnippet: string;
    changeType: ChangeType;
    sourceFile?: string;
    sourceLocation?: string;
    sourceQuote?: string;
    reason: string;
    missingEvidenceHint?: string;
  };

  // Attach any inline image/scanned PDF references (up to 2 files, <= 12MB each) for OCR deep-check
  const inlineAttachments: Array<{
    type: "image" | "document";
    mimeType: string;
    dataBase64: string;
  }> = [];

  let attachedCount = 0;
  for (const ref of references) {
    if (
      attachedCount < 2 &&
      ref.needsMultimodalOcr &&
      (ref.meta.format === "image" || ref.meta.format === "pdf") &&
      ref.buffer.length <= 12 * 1024 * 1024
    ) {
      inlineAttachments.push({
        type: ref.meta.format === "image" ? "image" : "document",
        mimeType: ref.meta.mimeType,
        dataBase64: ref.buffer.toString("base64"),
      });
      attachedCount++;
    }
  }

  const promptText = `=== MỤC CẦN SỬA CHỮA (ĐANG CHƯA ĐỦ CĂN CỨ) ===
Giáo án: ${item.lessonName}
Vị trí: ${item.locationLabel}
Cụm từ cần kiểm tra/viết lại (oldSnippet): "${item.oldSnippet}"
Đoạn văn gốc đầy đủ chứa cụm từ trên:
"${item.fullOriginalParagraph}"
Lý do trước đó bị đánh dấu chưa đủ căn cứ: ${item.reason}

=== ĐOẠN TRÍCH CĂN CỨ BỔ SUNG DO GIÁO VIÊN CUNG CẤP ===
${cleanNote || "(Giáo viên không nhập đoạn trích bổ sung — chỉ dùng tài liệu đã tải lên)"}

=== DANH SÁCH DỮ LIỆU CŨ ĐÃ PHÁT HIỆN (TUYỆT ĐỐI KHÔNG ĐỂ SÓT) ===
${oldTermsWarningBlock}

=== DANH MỤC CĂN CỨ ĐÃ TRÍCH XUẤT TỪ SGK/VĂN BẢN ===
${factsBlock || "(Trống)"}

=== TOÀN VĂN / TRÍCH LỤC TÀI LIỆU SGK & ĐỊA GIỚI ĐÃ TẢI LÊN ===
${fullRefBlocks.slice(0, 42000)}

Hãy rà soát lại sâu toàn bộ tài liệu trên (kể cả phần bảng biểu, chú thích, ảnh đính kèm). Nếu đủ căn cứ, hãy viết lại nội dung thật chuẩn xác khớp SGK để thay thế "${item.oldSnippet}". Nếu vẫn không có căn cứ, tuyệt đối KHÔNG bịa đặt và trả về outcome = "still_insufficient".`;

  try {
    const rewriteResp = await withRetry(() =>
      executeWithActiveProvider(
        {
          systemInstruction: rewriteSystemInstruction,
          prompt: promptText,
          inlineAttachments: inlineAttachments.length > 0 ? inlineAttachments : undefined,
          jsonSchema: rewriteSchema,
          expectJson: true,
          thinkingLevel: "high",
        },
        {
          action: "update_lesson_plan",
          accountEmail,
          documentsProcessed: 1,
        }
      )
    );

    const draft = safeParseJson<RewriteResp>(rewriteResp.text, {
      outcome: "still_insufficient",
      rewrittenSnippet: item.oldSnippet,
      changeType: "Chưa đủ căn cứ",
      reason: "AI không trả về kết quả hợp lệ từ tài liệu nguồn.",
    });

    // If AI honestly confirmed there is still no evidence in uploaded SGK
    if (
      draft.outcome === "still_insufficient" ||
      !draft.rewrittenSnippet?.trim() ||
      (!draft.sourceQuote?.trim() && !cleanNote)
    ) {
      return {
        ...item,
        status: "unverified",
        changeType: "Chưa đủ căn cứ",
        reason: draft.reason,
        rewriteAudit: {
          method: "ai_sgk_rewrite",
          checkedAt: nowIso,
          outcome: "still_insufficient",
          quoteVerifiedInSource: false,
          residualOldTermsFound: [],
          consistencyPassed: false,
          auditNote:
            "Đã rà soát sâu toàn bộ tài liệu SGK tải lên nhưng chưa tìm thấy bằng chứng trực tiếp — giữ nguyên nội dung cũ để đảm bảo không bịa số liệu.",
          missingEvidenceHint:
            draft.missingEvidenceHint ||
            "Hãy tải thêm trang SGK/văn bản địa giới liên quan hoặc dán đoạn trích chính thức vào ô căn cứ bổ sung rồi thử lại.",
          usedSupplementaryNote: Boolean(cleanNote),
        },
      };
    }

    const rewritten = draft.rewrittenSnippet.trim();
    const quote = (draft.sourceQuote ?? "").trim();

    // Stage B1: Verify verbatim source quote exists in uploaded docs or teacher's note
    const quoteVerified = verifyQuoteAgainstSources(quote, references, cleanNote);

    // Stage B2: Scan rewritten text for lingering old administrative terms / numbers
    const rewrittenNorm = normalizeForVerification(rewritten);
    const residualOldTermsFound: string[] = [];
    for (const oldEntry of knownOldTerms) {
      const oldNorm = normalizeForVerification(oldEntry.term);
      if (oldNorm.length >= 3 && rewrittenNorm.includes(oldNorm)) {
        residualOldTermsFound.push(oldEntry.term);
      }
    }

    // Stage C: Second focused Gemini self-audit verifying exact match with SGK & zero stale data
    const auditSchema = {
      type: "object",
      properties: {
        consistencyPassed: { type: "boolean" },
        auditNote: { type: "string" },
        warnings: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["consistencyPassed", "auditNote", "warnings"],
    };

    const auditResp = await withRetry(() =>
      executeWithActiveProvider(
        {
          systemInstruction:
            "Bạn là kiểm toán viên chất lượng giáo án. Kiểm tra đoạn văn AI vừa viết lại so với trích dẫn SGK nguồn và danh sách dữ liệu cũ. Kiểm tra: (1) Mọi số liệu, đơn vị, mốc thời gian, tên địa danh trong bản viết lại có khớp chính xác trích dẫn nguồn không? Có tự làm tròn hay suy diễn không? (2) Có còn sót địa danh/số liệu cũ nào không? Nếu đạt hoàn toàn trả về consistencyPassed = true, ngược lại false và liệt kê warnings rõ ràng.",
          prompt: `Câu cũ: "${item.oldSnippet}"
Bản AI viết lại: "${rewritten}"
Trích dẫn nguồn khai báo: "${quote || "(không có)"}" (Tệp: ${draft.sourceFile || "nguồn bổ sung"}, ${draft.sourceLocation || ""})
Danh sách dữ liệu cũ cần loại bỏ:
${oldTermsWarningBlock}
Đoạn căn cứ giáo viên bổ sung (nếu có): ${cleanNote || "(không có)"}`,
          jsonSchema: auditSchema,
          expectJson: true,
          thinkingLevel: "low",
        },
        {
          action: "verify_content",
          accountEmail,
          documentsProcessed: 0,
        }
      )
    );

    const audit = safeParseJson<{
      consistencyPassed: boolean;
      auditNote: string;
      warnings: string[];
    }>(auditResp.text, {
      consistencyPassed: false,
      auditNote: "Không hoàn tất bước tự kiểm tra chéo.",
      warnings: ["Cần giáo viên đọc đối chiếu thủ công."],
    });

    const combinedWarnings = [
      ...residualOldTermsFound.map((t) => `Phát hiện dữ liệu cũ còn sót: "${t}"`),
      ...(audit.warnings ?? []),
    ];
    if (!quoteVerified && references.some((r) => (r.fullText || "").length > 100)) {
      combinedWarnings.push(
        "Trích dẫn nguồn chưa khớp nguyên văn trong văn bản tệp — giáo viên nên kiểm tra lại số trang/ảnh gốc."
      );
    }

    const fullyClean =
      audit.consistencyPassed &&
      residualOldTermsFound.length === 0 &&
      (quoteVerified || Boolean(cleanNote) || inlineAttachments.length > 0);

    return {
      ...item,
      newSnippet: rewritten,
      teacherEditedSnippet: undefined,
      sourceFile: draft.sourceFile || (cleanNote ? "Căn cứ bổ sung giáo viên cung cấp" : ""),
      sourceLocation: draft.sourceLocation || (cleanNote ? "Trích dẫn bổ sung" : ""),
      sourceQuote: quote || cleanNote.slice(0, 280),
      changeType:
        draft.changeType === "Chưa đủ căn cứ"
          ? "Thay đổi kiến thức chuyên môn"
          : draft.changeType,
      status: "replace_suggested",
      reason: draft.reason,
      decision: "pending", // Always require teacher approval before final DOCX export!
      rewriteAudit: {
        method: "ai_sgk_rewrite",
        checkedAt: nowIso,
        outcome: fullyClean ? "rewritten_verified" : "rewritten_with_warnings",
        quoteVerifiedInSource: quoteVerified || Boolean(cleanNote),
        residualOldTermsFound,
        consistencyPassed: fullyClean,
        auditNote:
          combinedWarnings.length > 0
            ? `${audit.auditNote} · Lưu ý: ${combinedWarnings.join(" | ")}`
            : audit.auditNote,
        usedSupplementaryNote: Boolean(cleanNote),
      },
    };
  } catch (err) {
    throw new Error(formatAiError(err));
  }
}

