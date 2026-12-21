import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  PageOrientation,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import ExcelJS from "exceljs";
import { patchDocxBuffer } from "./docxEngine.ts";
import type { StoredDocument } from "./documentReader.ts";
import type { ComparisonItem, VerificationSummary } from "../src/types.ts";

const TABLE_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
};

function makeCell(
  text: string,
  options?: {
    bold?: boolean;
    color?: string;
    fill?: string;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    widthPct?: number;
    size?: number;
  }
): TableCell {
  return new TableCell({
    width: options?.widthPct
      ? { size: options.widthPct, type: WidthType.PERCENTAGE }
      : undefined,
    shading: options?.fill
      ? { type: ShadingType.CLEAR, fill: options.fill, color: "auto" }
      : undefined,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [
      new Paragraph({
        alignment: options?.align ?? AlignmentType.LEFT,
        children: [
          new TextRun({
            text: text || "—",
            bold: options?.bold ?? false,
            color: options?.color ?? "0F172A",
            size: options?.size ?? 20, // 10pt
            font: "Times New Roman",
          }),
        ],
      }),
    ],
  });
}

function statusVietnamese(status: ComparisonItem["status"]): string {
  switch (status) {
    case "updated":
      return "Đã cập nhật";
    case "replace_suggested":
      return "Đề xuất thay thế";
    case "unverified":
      return "CHƯA CÓ CĂN CỨ CẬP NHẬT";
    default:
      return "Giữ nguyên";
  }
}

function decisionVietnamese(decision: ComparisonItem["decision"]): string {
  switch (decision) {
    case "accepted":
      return "Đã chấp nhận";
    case "edited":
      return "Đã chỉnh sửa";
    case "rejected":
      return "Đã từ chối";
    default:
      return "Chờ xác nhận";
  }
}

/**
 * Export updated lesson plan as .docx.
 * For DOCX originals: strictly patches original XML preserving 100% formatting, tables, headers, footers, images, A4 layout.
 * For PDF/image originals: creates a clean A4 DOCX reconstruction.
 */
export async function exportLessonDocx(
  lesson: StoredDocument,
  comparisons: ComparisonItem[],
  mode: "clean" | "tracked"
): Promise<{ buffer: Buffer; appliedCount: number; skippedCount: number; preservedOriginal: boolean }> {
  const lessonChanges = comparisons.filter((c) => c.lessonId === lesson.meta.id);

  if (lesson.meta.format === "docx") {
    const result = await patchDocxBuffer(lesson.buffer, lessonChanges, mode);
    return {
      ...result,
      preservedOriginal: true,
    };
  }

  // Fallback reconstruction for PDF/image/text lesson plans
  const byNode = new Map<string, ComparisonItem[]>();
  for (const c of lessonChanges) {
    const list = byNode.get(c.nodeId) ?? [];
    list.push(c);
    byNode.set(c.nodeId, list);
  }

  let appliedCount = 0;
  const paragraphs: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [
        new TextRun({
          text:
            mode === "tracked"
              ? `${lesson.meta.name} (BẢN THEO DÕI THAY ĐỔI)`
              : `${lesson.meta.name} (BẢN HOÀN CHỈNH)`,
          bold: true,
          font: "Times New Roman",
          size: 28,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: "Lưu ý: Giáo án gốc ở định dạng PDF/ảnh nên bản Word được tái tạo chuẩn A4.",
          italics: true,
          color: "64748B",
          size: 18,
          font: "Times New Roman",
        }),
      ],
    }),
  ];

  for (const pNode of lesson.paragraphs) {
    const items = byNode.get(pNode.nodeId) ?? [];
    const active = items.filter(
      (c) =>
        (c.decision === "accepted" || c.decision === "edited") &&
        c.status !== "unchanged" &&
        c.status !== "unverified"
    );

    if (active.length === 0) {
      const unverified = items.filter((c) => c.status === "unverified");
      if (mode === "tracked" && unverified.length > 0) {
        paragraphs.push(
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: `${pNode.text} [CHƯA CÓ CĂN CỨ CẬP NHẬT]`,
                font: "Times New Roman",
                size: 22,
                color: "92400E",
                shading: { type: ShadingType.CLEAR, fill: "FEF3C7", color: "auto" },
              }),
            ],
          })
        );
      } else {
        paragraphs.push(
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: pNode.text,
                font: "Times New Roman",
                size: 22,
                bold: pNode.isHeading,
              }),
            ],
          })
        );
      }
      continue;
    }

    if (mode === "clean") {
      let text = pNode.text;
      for (const item of active) {
        const next = (item.teacherEditedSnippet ?? item.newSnippet).trim();
        if (text.includes(item.oldSnippet)) {
          text = text.replace(item.oldSnippet, next);
          appliedCount++;
        }
      }
      paragraphs.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [
            new TextRun({
              text,
              font: "Times New Roman",
              size: 22,
              bold: pNode.isHeading,
            }),
          ],
        })
      );
    } else {
      const runs: TextRun[] = [];
      let remaining = pNode.text;
      for (const item of active) {
        const idx = remaining.indexOf(item.oldSnippet);
        if (idx === -1) continue;
        if (idx > 0) {
          runs.push(new TextRun({ text: remaining.slice(0, idx), font: "Times New Roman", size: 22 }));
        }
        runs.push(
          new TextRun({
            text: item.oldSnippet,
            strike: true,
            color: "B91C1C",
            font: "Times New Roman",
            size: 22,
            shading: { type: ShadingType.CLEAR, fill: "FEE2E2", color: "auto" },
          })
        );
        runs.push(new TextRun({ text: " ", font: "Times New Roman", size: 22 }));
        runs.push(
          new TextRun({
            text: (item.teacherEditedSnippet ?? item.newSnippet).trim(),
            bold: true,
            color: "15803D",
            font: "Times New Roman",
            size: 22,
            shading: { type: ShadingType.CLEAR, fill: "DCFCE7", color: "auto" },
          })
        );
        remaining = remaining.slice(idx + item.oldSnippet.length);
        appliedCount++;
      }
      if (remaining) {
        runs.push(new TextRun({ text: remaining, font: "Times New Roman", size: 22 }));
      }
      paragraphs.push(new Paragraph({ spacing: { after: 120 }, children: runs }));
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 1134, bottom: 1134, left: 1417, right: 1134 },
          },
        },
        children: paragraphs,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return { buffer, appliedCount, skippedCount: 0, preservedOriginal: false };
}

/**
 * Export full side-by-side comparison report as a landscape A4 .docx document.
 */
export async function exportComparisonReportDocx(
  comparisons: ComparisonItem[],
  verification: VerificationSummary | null
): Promise<Buffer> {
  const headerRow = new TableRow({
    tableHeader: true,
    children: [
      makeCell("STT", { bold: true, fill: "0F4C5C", color: "FFFFFF", widthPct: 5, align: AlignmentType.CENTER }),
      makeCell("Vị trí trong giáo án", { bold: true, fill: "0F4C5C", color: "FFFFFF", widthPct: 17 }),
      makeCell("Nội dung cũ", { bold: true, fill: "0F4C5C", color: "FFFFFF", widthPct: 20 }),
      makeCell("Nội dung mới", { bold: true, fill: "0F4C5C", color: "FFFFFF", widthPct: 20 }),
      makeCell("Nguồn căn cứ", { bold: true, fill: "0F4C5C", color: "FFFFFF", widthPct: 20 }),
      makeCell("Phân loại & Trạng thái", { bold: true, fill: "0F4C5C", color: "FFFFFF", widthPct: 18 }),
    ],
  });

  const dataRows = comparisons.map((c, idx) => {
    const oldFill = c.status === "updated" || c.status === "replace_suggested" ? "FEF2F2" : undefined;
    const newFill = c.status === "updated" || c.status === "replace_suggested" ? "F0FDF4" : c.status === "unverified" ? "FEFCE8" : undefined;
    const statusFill =
      c.status === "unverified"
        ? "FEF3C7"
        : c.status === "unchanged"
          ? "F1F5F9"
          : "ECFDF5";
    const statusColor =
      c.status === "unverified"
        ? "92400E"
        : c.status === "unchanged"
          ? "475569"
          : "166534";

    const newDisplay =
      c.status === "unverified"
        ? "Giữ nguyên (chờ xác minh)"
        : c.status === "unchanged"
          ? "Không thay đổi"
          : c.teacherEditedSnippet ?? c.newSnippet;

    const src = [c.sourceFile, c.sourceLocation, c.sourceQuote ? `Trích: "${c.sourceQuote}"` : ""]
      .filter(Boolean)
      .join("\n");

    return new TableRow({
      children: [
        makeCell(String(idx + 1), { align: AlignmentType.CENTER, widthPct: 5 }),
        makeCell(`${c.lessonName}\n${c.locationLabel}`, { widthPct: 17, size: 18 }),
        makeCell(c.oldSnippet, { fill: oldFill, color: oldFill ? "991B1B" : "0F172A", widthPct: 20, size: 19 }),
        makeCell(newDisplay, { fill: newFill, color: newFill === "F0FDF4" ? "166534" : newFill === "FEFCE8" ? "92400E" : "475569", widthPct: 20, size: 19 }),
        makeCell(src || "Chưa có nguồn tương ứng trong tài liệu tải lên", { widthPct: 20, size: 18 }),
        makeCell(`${c.changeType}\n• ${statusVietnamese(c.status)}\n• ${decisionVietnamese(c.decision)}`, {
          fill: statusFill,
          color: statusColor,
          widthPct: 18,
          size: 18,
        }),
      ],
    });
  });

  const summaryLines: Paragraph[] = [];
  if (verification) {
    summaryLines.push(
      new Paragraph({
        spacing: { before: 120, after: 80 },
        children: [
          new TextRun({
            text: "TỔNG HỢP KIỂM TRA ĐỘ CHÍNH XÁC 3 LƯỢT",
            bold: true,
            size: 24,
            font: "Times New Roman",
            color: "0F4C5C",
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({
            text: `Tổng vị trí đã kiểm tra: ${verification.totalLocationsChecked} | Cần cập nhật: ${verification.totalNeedsUpdate} | Đã cập nhật: ${verification.totalUpdated} | Giữ nguyên: ${verification.totalUnchanged} | Chưa đủ căn cứ: ${verification.totalUnverified} | Chờ giáo viên xác nhận: ${verification.totalPendingReview}`,
            size: 20,
            font: "Times New Roman",
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 160 },
        children: [
          new TextRun({
            text: verification.isFullyVerified
              ? "Trạng thái xác minh: Đã kiểm tra và hoàn tất toàn bộ mục cập nhật."
              : `Trạng thái xác minh: CHƯA HOÀN TẤT 100% — ${verification.completionBlockReason ?? "Còn mục cần kiểm tra."}`,
            bold: true,
            color: verification.isFullyVerified ? "15803D" : "B45309",
            size: 20,
            font: "Times New Roman",
          }),
        ],
      })
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838,
              orientation: PageOrientation.LANDSCAPE,
            },
            margin: { top: 850, bottom: 850, left: 850, right: 850 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: "BÁO CÁO ĐỐI CHIẾU NỘI DUNG GIÁO ÁN TRƯỚC VÀ SAU CẬP NHẬT",
                bold: true,
                size: 28,
                font: "Times New Roman",
                color: "0F4C5C",
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 160 },
            children: [
              new TextRun({
                text: `GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH · Ngày xuất: ${new Date().toLocaleDateString("vi-VN")}`,
                italics: true,
                size: 20,
                color: "64748B",
                font: "Times New Roman",
              }),
            ],
          }),
          ...summaryLines,
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: TABLE_BORDERS,
            rows: [headerRow, ...dataRows],
          }),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/**
 * Export list of items lacking sufficient evidence (CHƯA CÓ CĂN CỨ CẬP NHẬT) as .docx
 */
export async function exportUnverifiedDocx(
  comparisons: ComparisonItem[]
): Promise<Buffer> {
  const unverified = comparisons.filter((c) => c.status === "unverified");

  const headerRow = new TableRow({
    tableHeader: true,
    children: [
      makeCell("STT", { bold: true, fill: "92400E", color: "FFFFFF", widthPct: 6, align: AlignmentType.CENTER }),
      makeCell("Giáo án & Vị trí", { bold: true, fill: "92400E", color: "FFFFFF", widthPct: 24 }),
      makeCell("Nội dung hiện giữ nguyên", { bold: true, fill: "92400E", color: "FFFFFF", widthPct: 28 }),
      makeCell("Ghi chú / Lý do cần kiểm tra", { bold: true, fill: "92400E", color: "FFFFFF", widthPct: 42 }),
    ],
  });

  const rows =
    unverified.length > 0
      ? unverified.map(
          (item, idx) =>
            new TableRow({
              children: [
                makeCell(String(idx + 1), { align: AlignmentType.CENTER, widthPct: 6 }),
                makeCell(`${item.lessonName}\n${item.locationLabel}`, { widthPct: 24, size: 19 }),
                makeCell(item.oldSnippet, { fill: "FEFCE8", color: "92400E", widthPct: 28, size: 19 }),
                makeCell(`CHƯA CÓ CĂN CỨ CẬP NHẬT. ${item.reason}`, { widthPct: 42, size: 19 }),
              ],
            })
        )
      : [
          new TableRow({
            children: [
              makeCell("—", { align: AlignmentType.CENTER, widthPct: 6 }),
              makeCell("—", { widthPct: 24 }),
              makeCell("Không có nội dung nào thiếu căn cứ.", { widthPct: 28 }),
              makeCell("Tất cả các mục được rà soát đều có đủ căn cứ đối chiếu.", { widthPct: 42 }),
            ],
          }),
        ];

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 100 },
            children: [
              new TextRun({
                text: "DANH SÁCH NỘI DUNG CHƯA ĐỦ CĂN CỨ CẬP NHẬT",
                bold: true,
                size: 28,
                color: "92400E",
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: `Tổng số mục cần giáo viên xác minh thêm: ${unverified.length} · Ngày xuất: ${new Date().toLocaleDateString("vi-VN")}`,
                italics: true,
                size: 20,
                color: "64748B",
                font: "Times New Roman",
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: TABLE_BORDERS,
            rows: [headerRow, ...rows],
          }),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/**
 * Export list of unverified items (plus full audit sheet) as .xlsx
 */
export async function exportUnverifiedXlsx(
  comparisons: ComparisonItem[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "GIÁO ÁN UPDATE AI";
  wb.created = new Date();

  const sheet1 = wb.addWorksheet("Chưa đủ căn cứ");
  sheet1.columns = [
    { header: "STT", key: "stt", width: 8 },
    { header: "Tên giáo án", key: "lessonName", width: 32 },
    { header: "Vị trí trong giáo án", key: "location", width: 34 },
    { header: "Nội dung cũ (giữ nguyên)", key: "oldText", width: 34 },
    { header: "Trạng thái", key: "status", width: 26 },
    { header: "Lý do / Cần giáo viên kiểm tra", key: "reason", width: 46 },
  ];

  sheet1.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet1.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF92400E" },
  };
  sheet1.getRow(1).alignment = { vertical: "middle", horizontal: "center", wrapText: true };

  const unverified = comparisons.filter((c) => c.status === "unverified");
  unverified.forEach((item, idx) => {
    const row = sheet1.addRow({
      stt: idx + 1,
      lessonName: item.lessonName,
      location: item.locationLabel,
      oldText: item.oldSnippet,
      status: "CHƯA CÓ CĂN CỨ CẬP NHẬT",
      reason: item.reason,
    });
    row.alignment = { vertical: "top", wrapText: true };
  });

  const sheet2 = wb.addWorksheet("Toàn bộ đối chiếu");
  sheet2.columns = [
    { header: "STT", key: "stt", width: 8 },
    { header: "Giáo án", key: "lesson", width: 28 },
    { header: "Vị trí", key: "loc", width: 30 },
    { header: "Nội dung cũ", key: "old", width: 32 },
    { header: "Nội dung mới", key: "next", width: 32 },
    { header: "Nguồn căn cứ", key: "src", width: 36 },
    { header: "Phân loại", key: "type", width: 26 },
    { header: "Trạng thái", key: "status", width: 22 },
    { header: "Quyết định GV", key: "decision", width: 18 },
  ];

  sheet2.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet2.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F4C5C" },
  };

  comparisons.forEach((item, idx) => {
    const row = sheet2.addRow({
      stt: idx + 1,
      lesson: item.lessonName,
      loc: item.locationLabel,
      old: item.oldSnippet,
      next: item.status === "unverified" || item.status === "unchanged" ? item.oldSnippet : item.teacherEditedSnippet ?? item.newSnippet,
      src: `${item.sourceFile}${item.sourceLocation ? ` (${item.sourceLocation})` : ""}`,
      type: item.changeType,
      status: statusVietnamese(item.status),
      decision: decisionVietnamese(item.decision),
    });
    row.alignment = { vertical: "top", wrapText: true };
  });

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}
