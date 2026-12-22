import { executeWithActiveProvider, type AIResponseResult } from "./aiProvider.ts";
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
import type { StoredDocument } from "./documentReader.ts";
import type {
  AnalysisProgressEvent,
  ComparisonItem,
  ExtractedFact,
} from "../src/types.ts";

/**
 * Analyze a single document text snippet via the active configured AI provider adapter.
 */
export async function analyzeDocumentViaGateway(
  text: string,
  documentName: string,
  accountEmail: string
): Promise<AIResponseResult> {
  return executeWithActiveProvider(
    {
      systemInstruction:
        "Bạn là chuyên gia phân tích tài liệu giáo dục Việt Nam. Hãy trích xuất ngắn gọn cấu trúc, các địa danh, đơn vị hành chính, số liệu thống kê, đơn vị tính và mốc thời gian có trong văn bản. Chỉ dựa trên văn bản được cung cấp, không suy diễn từ trí nhớ.",
      prompt: `Tài liệu: "${documentName}"\n\nNội dung:\n${text.slice(0, 32000)}`,
      thinkingLevel: "medium",
    },
    {
      action: "analyze_document",
      accountEmail,
      documentsProcessed: 1,
    }
  );
}

/**
 * Compare old lesson text with new reference text via the active configured AI provider adapter.
 */
export async function compareDocumentsViaGateway(
  oldText: string,
  referenceText: string,
  accountEmail: string
): Promise<AIResponseResult> {
  return executeWithActiveProvider(
    {
      systemInstruction:
        "Bạn là chuyên gia kiểm định giáo án Việt Nam. So sánh giáo án cũ với sách giáo khoa/văn bản địa giới mới. Giữ nguyên cấu trúc giáo án cũ, chỉ chỉ ra những nội dung thực sự thay đổi kèm trích dẫn nguyên văn từ tài liệu nguồn; nếu không có căn cứ đánh dấu CHƯA CÓ CĂN CỨ CẬP NHẬT. Trả về JSON mảng items [{oldSnippet, newSnippet, sourceQuote, changeType, status, reason}].",
      prompt: `=== TÀI LIỆU NGUỒN MỚI ===\n${referenceText.slice(0, 20000)}\n\n=== GIÁO ÁN CŨ ===\n${oldText.slice(0, 16000)}`,
      expectJson: true,
      thinkingLevel: "medium",
    },
    {
      action: "compare_documents",
      accountEmail,
      documentsProcessed: 2,
    }
  );
}

/**
 * Propose updated wording for a specific lesson excerpt based strictly on supplied SGK reference text.
 */
export async function updateLessonSnippetViaGateway(
  oldSnippet: string,
  referenceText: string,
  accountEmail: string
): Promise<AIResponseResult> {
  return executeWithActiveProvider(
    {
      systemInstruction:
        "Bạn là biên tập viên giáo án Việt Nam. Chỉ viết lại cụm từ/đoạn văn cũ dựa trực tiếp trên tài liệu nguồn được cung cấp. Giữ nguyên giọng văn sư phạm, số liệu, đơn vị tính, mốc thời gian. Nếu thiếu căn cứ, giữ nguyên và ghi rõ CHƯA CÓ CĂN CỨ CẬP NHẬT.",
      prompt: `=== CĂN CỨ NGUỒN ===\n${referenceText.slice(0, 24000)}\n\n=== ĐOẠN CŨ CẦN CẬP NHẬT ===\n${oldSnippet}`,
      thinkingLevel: "medium",
    },
    {
      action: "update_lesson_plan",
      accountEmail,
      documentsProcessed: 1,
    }
  );
}

/**
 * Verify post-update lesson content for lingering old terms or inconsistencies.
 */
export async function verifyLessonContentViaGateway(
  updatedContent: string,
  referenceText: string,
  accountEmail: string
): Promise<AIResponseResult> {
  return executeWithActiveProvider(
    {
      systemInstruction:
        "Bạn là kiểm toán viên chất lượng giáo án Việt Nam. Kiểm tra xem giáo án sau cập nhật còn sót địa danh/đơn vị hành chính cũ, số liệu cũ, hoặc mâu thuẫn nội bộ nào so với tài liệu nguồn hay không. Trả về JSON {isConsistent, warnings: [{severity, snippet, message, suggestion}]}.",
      prompt: `=== TÀI LIỆU NGUỒN ===\n${referenceText.slice(0, 18000)}\n\n=== GIÁO ÁN SAU CẬP NHẬT ===\n${updatedContent.slice(0, 18000)}`,
      expectJson: true,
      thinkingLevel: "low",
    },
    {
      action: "verify_content",
      accountEmail,
      documentsProcessed: 1,
    }
  );
}

export async function runSessionLessonAnalysis(
  sessionId: string,
  lessons: StoredDocument[],
  references: StoredDocument[],
  emit: (event: AnalysisProgressEvent) => void,
  accountEmail?: string
) {
  return runFullDocumentAnalysis(sessionId, lessons, references, emit, accountEmail);
}

export async function runSessionItemRewrite(
  item: ComparisonItem,
  references: StoredDocument[],
  extractedFacts: ExtractedFact[],
  allComparisons: ComparisonItem[],
  supplementaryNote?: string,
  accountEmail?: string
) {
  return rewriteUnverifiedItemWithSgk(
    item,
    references,
    extractedFacts,
    allComparisons,
    supplementaryNote,
    accountEmail
  );
}

export {
  runThreePassVerification,
  exportLessonDocx,
  exportComparisonReportDocx,
  exportUnverifiedDocx,
  exportUnverifiedXlsx,
};
