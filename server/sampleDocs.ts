import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

const BORDER = {
  top: { style: BorderStyle.SINGLE, size: 6, color: "334155" },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: "334155" },
  left: { style: BorderStyle.SINGLE, size: 6, color: "334155" },
  right: { style: BorderStyle.SINGLE, size: 6, color: "334155" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "64748B" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "64748B" },
};

/**
 * Generates a realistic, properly formatted A4 Vietnamese Geography lesson plan (.docx)
 * containing headers, footers, structured tables, outdated admin boundaries and stats
 * so teachers or automated QA can upload it directly and run the REAL Gemini pipeline.
 */
export async function buildSampleOldLessonDocx(): Promise<Buffer> {
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 1134, bottom: 1134, left: 1417, right: 1134 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: "Kế hoạch bài dạy môn Địa lí 12 — Năm học 2023–2024",
                    italics: true,
                    size: 18,
                    color: "475569",
                    font: "Times New Roman",
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: "Trang ", size: 18, font: "Times New Roman" }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 18, font: "Times New Roman" }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: "TRƯỜNG THPT NGUYỄN HUỆ · TỔ LỊCH SỬ - ĐỊA LÍ",
                bold: true,
                size: 24,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 160 },
            children: [
              new TextRun({
                text: "BÀI 18: THỰC HÀNH PHÁT TRIỂN KINH TẾ VÀ ĐỊA GIỚI HÀNH CHÍNH VIỆT NAM",
                bold: true,
                size: 28,
                color: "0F4C5C",
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: "I. MỤC TIÊU BÀI HỌC",
                bold: true,
                size: 24,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: "1. Về kiến thức: Học sinh trình bày được cơ cấu đơn vị hành chính Việt Nam gồm 63 tỉnh, thành phố trực thuộc trung ương (trong đó có 5 thành phố trực thuộc trung ương là Hà Nội, Hải Phòng, Đà Nẵng, TP. Hồ Chí Minh và Cần Thơ).",
                size: 22,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: "2. Phân tích vai trò của tỉnh Thừa Thiên Huế trong vùng Bắc Trung Bộ và Duyên hải miền Trung.",
                size: 22,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: "3. Nhận xét quy mô dân số Việt Nam đạt 98,5 triệu người và mật độ dân số trung bình 297 người/km².",
                size: 22,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: "II. TIẾN TRÌNH DẠY HỌC",
                bold: true,
                size: 24,
                font: "Times New Roman",
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: BORDER,
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  new TableCell({
                    width: { size: 50, type: WidthType.PERCENTAGE },
                    shading: { type: ShadingType.CLEAR, fill: "E2E8F0", color: "auto" },
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.CENTER,
                        children: [
                          new TextRun({
                            text: "HOẠT ĐỘNG CỦA GIÁO VIÊN VÀ HỌC SINH",
                            bold: true,
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    width: { size: 50, type: WidthType.PERCENTAGE },
                    shading: { type: ShadingType.CLEAR, fill: "E2E8F0", color: "auto" },
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        alignment: AlignmentType.CENTER,
                        children: [
                          new TextRun({
                            text: "SẢN PHẨM DỰ KIẾN",
                            bold: true,
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "Hoạt động 1: Khởi động (5 phút)",
                            bold: true,
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "GV hỏi: Hiện nay nước ta có bao nhiêu tỉnh, thành phố trực thuộc trung ương và tỉnh Thừa Thiên Huế có đặc điểm vị trí gì?",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "- Việt Nam có 63 tỉnh, thành phố trực thuộc trung ương, gồm 58 tỉnh và 5 thành phố trực thuộc trung ương.",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "- Tỉnh Thừa Thiên Huế nằm ở khu vực miền Trung.",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "Hoạt động 2: Phân tích số liệu (25 phút)",
                            bold: true,
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "GV yêu cầu HS thảo luận nhóm về dân số cả nước, sản lượng lúa và sản lượng thủy sản năm gần nhất, đồng thời nhận xét về huyện Cẩm Xuyên thuộc tỉnh Hà Tĩnh.",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                    ],
                  }),
                  new TableCell({
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "- Dân số cả nước năm 2021: 98,5 triệu người.",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "- Diện tích tự nhiên cả nước: 331 345 km².",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "- Sản lượng lúa cả nước đạt 43,9 triệu tấn.",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: "- Tỉ trọng khu vực dịch vụ trong GDP đạt 41,2%.",
                            size: 21,
                            font: "Times New Roman",
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
          new Paragraph({
            spacing: { before: 140, after: 80 },
            children: [
              new TextRun({
                text: "III. CÂU HỎI LUYỆN TẬP",
                bold: true,
                size: 24,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: "Câu 1: Kể tên 5 thành phố trực thuộc trung ương của nước ta và cho biết quy mô dân số Việt Nam hiện đạt khoảng 98,5 triệu người có thuận lợi gì cho thị trường lao động?",
                size: 22,
                font: "Times New Roman",
              }),
            ],
          }),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/**
 * Generates a realistic updated sample reference document (.docx) simulating
 * an updated textbook/official statistical excerpt for end-to-end verification.
 */
export async function buildSampleReferenceDocx(): Promise<Buffer> {
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: "TÀI LIỆU CẬP NHẬT SÁCH GIÁO KHOA & ĐỊA GIỚI HÀNH CHÍNH VIỆT NAM (MẪU ĐỐI CHIẾU)",
                bold: true,
                size: 26,
                color: "0F4C5C",
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 100 },
            children: [
              new TextRun({
                text: "Trang 42 · Bài 18: Đơn vị hành chính và số liệu thống kê mới (trích dẫn mẫu kiểm thử hệ thống)",
                italics: true,
                size: 20,
                font: "Times New Roman",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: "1. Thay đổi đơn vị hành chính cấp tỉnh/thành phố: Kể từ ngày 01/01/2025, tỉnh Thừa Thiên Huế chính thức trở thành thành phố Huế trực thuộc trung ương (thành phố trực thuộc trung ương thứ 6 của Việt Nam). Cơ cấu gồm 57 tỉnh và 6 thành phố trực thuộc trung ương (Hà Nội, Hải Phòng, Huế, Đà Nẵng, TP. Hồ Chí Minh và Cần Thơ).",
                size: 22,
                font: "Times New Roman",
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: BORDER,
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  new TableCell({
                    shading: { type: ShadingType.CLEAR, fill: "E2E8F0", color: "auto" },
                    margins: { top: 60, bottom: 60, left: 80, right: 80 },
                    children: [new Paragraph({ children: [new TextRun({ text: "Chỉ tiêu thống kê (Bảng 18.1, tr. 43)", bold: true, size: 20, font: "Times New Roman" })] })],
                  }),
                  new TableCell({
                    shading: { type: ShadingType.CLEAR, fill: "E2E8F0", color: "auto" },
                    margins: { top: 60, bottom: 60, left: 80, right: 80 },
                    children: [new Paragraph({ children: [new TextRun({ text: "Số liệu chính thức", bold: true, size: 20, font: "Times New Roman" })] })],
                  }),
                  new TableCell({
                    shading: { type: ShadingType.CLEAR, fill: "E2E8F0", color: "auto" },
                    margins: { top: 60, bottom: 60, left: 80, right: 80 },
                    children: [new Paragraph({ children: [new TextRun({ text: "Mốc thời gian", bold: true, size: 20, font: "Times New Roman" })] })],
                  }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Dân số Việt Nam", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "100,3 triệu người", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Năm 2023", size: 20, font: "Times New Roman" })] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Mật độ dân số trung bình", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "303 người/km²", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Năm 2023", size: 20, font: "Times New Roman" })] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Diện tích tự nhiên cả nước", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "331 345 km²", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Không đổi", size: 20, font: "Times New Roman" })] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Sản lượng lúa cả nước", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "43,5 triệu tấn", size: 20, font: "Times New Roman" })] })] }),
                  new TableCell({ margins: { top: 60, bottom: 60, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: "Năm 2023", size: 20, font: "Times New Roman" })] })] }),
                ],
              }),
            ],
          }),
          new Paragraph({
            spacing: { before: 100 },
            children: [
              new TextRun({
                text: "Lưu ý: Tài liệu mẫu này không cung cấp số liệu mới về tỉ trọng khu vực dịch vụ trong GDP và không cung cấp thông tin sắp xếp cấp xã/huyện tại huyện Cẩm Xuyên (Hà Tĩnh) để kiểm tra khả năng AI giữ nguyên và đánh dấu CHƯA CÓ CĂN CỨ CẬP NHẬT.",
                italics: true,
                size: 20,
                color: "475569",
                font: "Times New Roman",
              }),
            ],
          }),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}
