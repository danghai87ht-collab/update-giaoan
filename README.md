# GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH

Ứng dụng web hỗ trợ giáo viên cập nhật, đối chiếu và chuẩn hóa giáo án cũ theo sách giáo khoa mới và văn bản sắp xếp địa giới hành chính Việt Nam, **bảo toàn nguyên vẹn cấu trúc tệp Word (.docx) gốc**.

- **Tự động kết nối máy chủ**: Không cần đăng nhập hay cấu hình cài đặt trong giao diện.
- **Xử lý trực tiếp bằng Google Gemini API**: Đọc khóa `GEMINI_API_KEY` từ biến môi trường máy chủ (không lộ khóa ra trình duyệt).
- **Không lưu lại thao tác**: Mọi tài liệu, kết quả đối chiếu và thao tác chỉ xử lý tạm trong bộ nhớ phiên làm việc và tự giải phóng sau khi hết hạn hoặc khi người dùng xóa phiên.

## Cấu trúc chính

- `server.ts`: Máy chủ Express xử lý tải tệp tạm thời, luồng SSE phân tích và xuất DOCX/XLSX.
- `server/analyzer.ts`: Kết nối trực tiếp `@google/genai` (mô hình `gemini-helium`), chạy quy trình đối chiếu 6 bước, sửa chữa mục chưa đủ căn cứ và kiểm tra 3 lượt.
- `server/documentReader.ts`, `server/docxEngine.ts`, `server/exportEngine.ts`: Đọc PDF/DOCX/ảnh và cập nhật trực tiếp XML của tệp `.docx`.
- `src/App.tsx` & `src/components/`: 4 phân hệ **Tổng quan**, **Tải tài liệu**, **Đối chiếu**, **Kiểm tra & Xuất**.

## Chạy ứng dụng

```bash
cp .env.example .env
# Điền GEMINI_API_KEY vào tệp .env
npm ci
npm run build
npm run start
```
