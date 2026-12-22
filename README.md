# GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH

Ứng dụng web hỗ trợ giáo viên đối chiếu và cập nhật nội dung giáo án cũ (đặc biệt là địa giới hành chính và số liệu mới) dựa trên sách giáo khoa và tài liệu bổ sung, đồng thời bảo toàn cấu trúc XML gốc của tệp Word (`.docx`).

## Các phân hệ chính

1. **Tổng quan**: Xem trạng thái phiên làm việc và truy cập nhanh các bước.
2. **Tải tài liệu**: Tải lên giáo án cũ, sách giáo khoa mới, tài liệu địa giới hành chính (DOCX, PDF, ảnh, TXT) hoặc nạp bộ tệp DOCX mẫu.
3. **Đối chiếu**: Xem bảng đối chiếu trước/sau kèm trích dẫn nguồn, duyệt từng mục hoặc yêu cầu AI viết lại các mục chưa đủ căn cứ bám sát SGK.
4. **Kiểm tra & Xuất**: Chạy kiểm tra 3 lượt và xuất giáo án hoàn chỉnh (`.docx`), bản theo dõi thay đổi (`.docx`), báo cáo đối chiếu (`.docx`), và danh sách mục chưa đủ căn cứ (`.docx`, `.xlsx`).

## Kiến trúc & Bảo mật khóa API

- **Chạy chung một codebase cho cả cục bộ/AI Studio và Vercel**:
  - Cục bộ / Node.js: `server.ts` gọi `createApiApp()` từ `server/app.ts` cùng Vite/static `dist/`.
  - Vercel: `vercel.json` định tuyến `/api/*` tới `api/index.ts` (dùng chung `createApiApp()`), không cần tách Backend riêng hay cấu hình CORS.
- **Lấy và kiểm tra API key an toàn ở phía máy chủ**:
  - `server/config.ts` đọc động `process.env.GEMINI_API_KEY` (hỗ trợ dự phòng `GOOGLE_API_KEY`) trên từng lần gọi AI, loại bỏ giá trị mẫu/rỗng và khởi tạo mới `new GoogleGenAI({ apiKey })` ngay trong hàm xử lý.
  - Endpoint `GET /api/config/status` chỉ trả trạng thái đã cấu hình hay chưa (`configured: true/false`), **tuyệt đối không trả về khóa API thô**.
  - Không có ô nhập API key hay lưu khóa trong `localStorage`/`sessionStorage` trên trình duyệt.

## Triển khai lên Vercel không bị lỗi

1. Lấy khóa API tại [Google AI Studio](https://aistudio.google.com/apikey).
2. Import dự án lên **Vercel** (giữ nguyên `vercel.json`, `buildCommand`: `npm run build`, `outputDirectory`: `dist`).
3. Vào **Project Settings → Environment Variables**, thêm:
   - Key: `GEMINI_API_KEY`
   - Value: *(khóa API vừa tạo — không thêm tiền tố `VITE_`)*
   - Chọn đầy đủ môi trường **Production**, **Preview** (và **Development** nếu cần).
4. Nhấn **Redeploy** để áp dụng biến môi trường.

> Lưu ý vận hành: Dữ liệu phiên làm việc (tài liệu đã tải lên và kết quả phân tích) hiện được lưu tạm trong bộ nhớ RAM của máy chủ. Khi chạy trên Vercel Serverless đa instance hoặc sau khi instance ngủ đông, phiên tạm có thể được làm mới nếu chuyển giữa các instance.
