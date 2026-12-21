export type DocumentCategory = "lesson" | "textbook" | "admin";

export type ChangeStatus =
  | "updated"
  | "replace_suggested"
  | "unverified"
  | "unchanged";

export type ChangeType =
  | "Thay đổi địa giới hành chính"
  | "Thay đổi tên gọi đơn vị hành chính"
  | "Thay đổi số liệu thống kê"
  | "Thay đổi kiến thức chuyên môn"
  | "Chưa đủ căn cứ"
  | "Không thay đổi";

export type DecisionState = "pending" | "accepted" | "rejected" | "edited";

export interface DocumentParagraphNode {
  nodeId: string;
  xmlPart: string; // e.g., "word/document.xml", "word/header1.xml"
  locationLabel: string; // Human-readable Vietnamese location in lesson plan
  sectionHeading: string;
  tableInfo?: {
    tableIndex: number;
    rowIndex: number;
    colIndex: number;
    colHeader?: string;
  };
  isHeading: boolean;
  text: string;
}

export interface UploadedDocumentMeta {
  id: string;
  name: string;
  category: DocumentCategory;
  mimeType: string;
  size: number;
  format: "docx" | "pdf" | "image" | "text";
  orderIndex: number;
  paragraphCount: number;
  tableCount: number;
  headerFooterCount: number;
  imageCount: number;
  pageEstimate: number;
  ocrUsed: boolean;
  wordPreservationReady: boolean;
  warnings: string[];
  extractedPreview: string;
}

export interface ExtractedFact {
  id: string;
  category:
    | "Tỉnh/Thành phố"
    | "Xã/Phường/ĐVHC"
    | "Vùng kinh tế/địa lí"
    | "Số lượng ĐVHC"
    | "Diện tích"
    | "Dân số"
    | "Mật độ dân số"
    | "Sản lượng"
    | "Tỉ trọng"
    | "Tốc độ tăng trưởng"
    | "Số liệu thống kê khác"
    | "Địa danh/Công trình/Cơ quan"
    | "Kiến thức chuyên môn";
  subject: string;
  factValue: string;
  unit?: string;
  timePeriod?: string;
  sourceFile: string;
  sourceLocation: string; // Page, lesson, table, chart
  verbatimQuote: string;
  oldEquivalentHint?: string;
}

export interface RewriteAuditInfo {
  method: "ai_sgk_rewrite";
  checkedAt: string;
  outcome: "rewritten_verified" | "rewritten_with_warnings" | "still_insufficient";
  quoteVerifiedInSource: boolean;
  residualOldTermsFound: string[];
  consistencyPassed: boolean;
  auditNote: string;
  missingEvidenceHint?: string;
  usedSupplementaryNote?: boolean;
}

export interface ComparisonItem {
  id: string;
  index: number;
  lessonId: string;
  lessonName: string;
  nodeId: string;
  xmlPart: string;
  locationLabel: string;
  oldSnippet: string; // Exact substring inside original paragraph
  fullOriginalParagraph: string;
  newSnippet: string; // Proposed updated snippet (verbatim from source)
  teacherEditedSnippet?: string;
  sourceFile: string;
  sourceLocation: string; // Page, lesson, table, chart
  sourceQuote: string;
  changeType: ChangeType;
  status: ChangeStatus;
  reason: string;
  decision: DecisionState;
  verifiedInParagraph: boolean; // Server-verified exact substring match
  rewriteAudit?: RewriteAuditInfo;
}

export interface VerificationPassFinding {
  pass: 1 | 2 | 3;
  lessonId: string;
  lessonName: string;
  locationLabel: string;
  severity: "warning" | "error" | "info";
  snippet: string;
  message: string;
  suggestion: string;
}

export interface VerificationSummary {
  pass1Title: string;
  pass1Status: "passed" | "warning" | "issues";
  pass1CheckedCount: number;
  pass1Findings: VerificationPassFinding[];

  pass2Title: string;
  pass2Status: "passed" | "warning" | "issues";
  pass2CheckedCount: number;
  pass2Findings: VerificationPassFinding[];

  pass3Title: string;
  pass3Status: "passed" | "warning" | "issues";
  pass3CheckedCount: number;
  pass3Findings: VerificationPassFinding[];

  totalLocationsChecked: number;
  totalNeedsUpdate: number;
  totalUpdated: number;
  totalUnchanged: number;
  totalUnverified: number;
  totalPendingReview: number;
  isFullyVerified: boolean;
  completionBlockReason?: string;
  verifiedAt: string;
}

export interface AnalysisSessionSnapshot {
  sessionId: string;
  lessons: UploadedDocumentMeta[];
  references: UploadedDocumentMeta[];
  extractedFacts: ExtractedFact[];
  comparisons: ComparisonItem[];
  verification: VerificationSummary | null;
  warnings: string[];
  completedAt: string | null;
}

export interface AnalysisProgressEvent {
  type: "progress" | "complete" | "error";
  step: number; // 1..6 + 7 for 3-pass check
  totalSteps: number;
  stageLabel: string;
  detail: string;
  percent: number;
  payload?: AnalysisSessionSnapshot;
  error?: string;
}

export interface SampleLessonPreview {
  lessonName: string;
  referenceName: string;
  description: string;
}
