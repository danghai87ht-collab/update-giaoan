# GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH

Ứng dụng web hỗ trợ giáo viên đối chiếu và cập nhật nội dung giáo án cũ (đặc biệt là địa giới hành chính và số liệu mới) dựa trên sách giáo khoa và tài liệu bổ sung, đồng thời bảo toàn cấu trúc XML gốc của tệp Word (`.docx`).

## Các phân hệ chính

1. **Tổng quan**: Xem trạng thái phiên làm việc và truy cập nhanh các bước.
2. **Tải tài liệu**: Tải lên giáo án cũ, sách giáo khoa mới, tài liệu địa giới hành chính (DOCX, PDF, ảnh, TXT) hoặc nạp bộ tệp DOCX mẫu.
3. **Đối chiếu**: Xem bảng đối chiếu trước/sau kèm trích dẫn nguồn, duyệt từng mục hoặc yêu cầu AI viết lại các mục chưa đủ căn cứ bám sát SGK.
4. **Kiểm tra & Xuất**: Chạy kiểm tra 3 lượt và xuất giáo án hoàn chỉnh (`.docx`), bản theo dõi thay đổi (`.docx`), báo cáo đối chiếu (`.docx`), và danh sách mục chưa đủ căn cứ (`.docx`, `.xlsx`).

## Kiến trúc & Bảo mật khóa API

- Frontend (React + Vite + Tailwind) gọi trực tiếp các route `/api/session/*` trên cùng máy chủ Express.
- Dữ liệu tài liệu và kết quả phân tích được xử lý tạm thời trong bộ nhớ phiên trên máy chủ (tự động dọn sau 2 giờ), không lưu vào trình duyệt.
- Biến môi trường `GEMINI_API_KEY` được giữ hoàn toàn ở phía máy chủ; mỗi lần gọi AI đều kiểm tra rỗng và khởi tạo mới `GoogleGenAI({ apiKey })` ngay trong hàm xử lý.

## Biến môi trường (`.env`)

- `GEMINI_API_KEY`: Khóa Gemini API cấu hình trên máy chủ (Secrets / `.env`).
- `PORT`: Cổng chạy máy chủ (mặc định `3000`).
