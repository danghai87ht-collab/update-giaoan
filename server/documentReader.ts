import { extractText, getDocumentProxy } from "unpdf";
import { parseDocxBuffer, type ParsedDocxStructure } from "./docxEngine.ts";
import type { DocumentCategory, DocumentParagraphNode, UploadedDocumentMeta } from "../src/types.ts";

export interface StoredDocument {
  meta: UploadedDocumentMeta;
  buffer: Buffer;
  paragraphs: DocumentParagraphNode[];
  fullText: string;
  needsMultimodalOcr: boolean;
}

function detectFormat(filename: string, mimeType: string): "docx" | "pdf" | "image" | "text" {
  const lower = filename.toLowerCase();
  if (
    lower.endsWith(".docx") ||
    mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") {
    return "pdf";
  }
  if (
    /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(lower) ||
    mimeType.startsWith("image/")
  ) {
    return "image";
  }
  return "text";
}

function textToParagraphNodes(text: string): DocumentParagraphNode[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  let heading = "Nội dung chính";
  return lines.map((line, i) => {
    const isHeading =
      line.length < 110 &&
      /^(I|II|III|IV|V|VI|VII|VIII|IX|X|A|B|C|D|\d+)\.\s+/.test(line);
    if (isHeading) heading = line.slice(0, 90);
    return {
      nodeId: `txt-p${i}`,
      xmlPart: "text",
      locationLabel: `${heading} · Đoạn ${i + 1}`,
      sectionHeading: heading,
      isHeading,
      text: line,
    };
  });
}

export async function ingestUploadedFile(
  id: string,
  originalName: string,
  mimeType: string,
  buffer: Buffer,
  category: DocumentCategory,
  orderIndex: number
): Promise<StoredDocument> {
  const format = detectFormat(originalName, mimeType);
  const warnings: string[] = [];

  if (format === "docx") {
    let parsed: ParsedDocxStructure;
    try {
      parsed = await parseDocxBuffer(buffer);
    } catch (err) {
      throw new Error(
        `Không thể đọc tệp Word "${originalName}": ${
          err instanceof Error ? err.message : "Định dạng không hợp lệ."
        }`
      );
    }

    return {
      meta: {
        id,
        name: originalName,
        category,
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: buffer.length,
        format: "docx",
        orderIndex,
        paragraphCount: parsed.paragraphs.length,
        tableCount: parsed.tableCount,
        headerFooterCount: parsed.headerFooterCount,
        imageCount: parsed.imageCount,
        pageEstimate: parsed.pageEstimate,
        ocrUsed: false,
        wordPreservationReady: category === "lesson",
        warnings: parsed.warnings,
        extractedPreview: parsed.fullText.slice(0, 320),
      },
      buffer,
      paragraphs: parsed.paragraphs,
      fullText: parsed.fullText,
      needsMultimodalOcr: parsed.paragraphs.length === 0,
    };
  }

  if (format === "pdf") {
    let extractedText = "";
    let totalPages = 1;
    try {
      const uint8 = new Uint8Array(buffer);
      const pdf = await getDocumentProxy(uint8);
      totalPages = pdf.numPages || 1;
      const result = await extractText(pdf, { mergePages: false });
      const pages = Array.isArray(result.text) ? result.text : [String(result.text || "")];
      extractedText = pages
        .map((p, idx) => `--- Trang ${idx + 1} ---\n${p.trim()}`)
        .join("\n\n")
        .trim();
    } catch {
      warnings.push(
        "PDF có thể ở dạng scan hoặc chứa nhiều bảng/bản đồ; AI sẽ đọc trực tiếp bằng thị giác đa phương thức (OCR)."
      );
    }

    const lowTextDensity = extractedText.replace(/---\s*Trang\s*\d+\s*---/g, "").trim().length < 180;
    if (lowTextDensity) {
      warnings.push(
        "Phát hiện PDF có ít văn bản lớp chữ (dạng ảnh scan hoặc bản đồ) — đã bật chế độ đọc OCR bằng Gemini."
      );
    }
    if (category === "lesson") {
      warnings.push(
        "Tệp giáo án gốc là PDF: bản xuất DOCX sẽ được tái tạo chuẩn A4 (để giữ nguyên 100% định dạng gốc, ưu tiên tải tệp .docx)."
      );
    }

    const paragraphs = textToParagraphNodes(extractedText);

    return {
      meta: {
        id,
        name: originalName,
        category,
        mimeType: "application/pdf",
        size: buffer.length,
        format: "pdf",
        orderIndex,
        paragraphCount: paragraphs.length,
        tableCount: 0,
        headerFooterCount: 0,
        imageCount: lowTextDensity ? totalPages : 0,
        pageEstimate: totalPages,
        ocrUsed: lowTextDensity,
        wordPreservationReady: false,
        warnings,
        extractedPreview: extractedText.slice(0, 320),
      },
      buffer,
      paragraphs,
      fullText: extractedText,
      needsMultimodalOcr: lowTextDensity || category === "textbook" || category === "admin",
    };
  }

  if (format === "image") {
    return {
      meta: {
        id,
        name: originalName,
        category,
        mimeType: mimeType || "image/jpeg",
        size: buffer.length,
        format: "image",
        orderIndex,
        paragraphCount: 0,
        tableCount: 0,
        headerFooterCount: 0,
        imageCount: 1,
        pageEstimate: 1,
        ocrUsed: true,
        wordPreservationReady: false,
        warnings: [
          "Tệp hình ảnh sẽ được đọc tự động (văn bản, bảng biểu, bản đồ, chú thích, số liệu) bằng OCR Gemini.",
        ],
        extractedPreview: "Đang chờ Gemini OCR đọc nội dung hình ảnh...",
      },
      buffer,
      paragraphs: [],
      fullText: "",
      needsMultimodalOcr: true,
    };
  }

  // Plain text / markdown fallback
  const text = buffer.toString("utf-8");
  const paragraphs = textToParagraphNodes(text);
  return {
    meta: {
      id,
      name: originalName,
      category,
      mimeType: mimeType || "text/plain",
      size: buffer.length,
      format: "text",
      orderIndex,
      paragraphCount: paragraphs.length,
      tableCount: 0,
      headerFooterCount: 0,
      imageCount: 0,
      pageEstimate: Math.max(1, Math.round(text.length / 2000)),
      ocrUsed: false,
      wordPreservationReady: false,
      warnings,
      extractedPreview: text.slice(0, 320),
    },
    buffer,
    paragraphs,
    fullText: text,
    needsMultimodalOcr: false,
  };
}
