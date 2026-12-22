# GIÁO ÁN UPDATE AI – CẬP NHẬT GIÁO ÁN THÔNG MINH

Ứng dụng hỗ trợ giáo viên cập nhật, đối chiếu và chuẩn hóa giáo án cũ theo sách giáo khoa mới và văn bản sắp xếp địa giới hành chính Việt Nam, **bảo toàn nguyên vẹn cấu trúc tệp Word (.docx) gốc**, tích hợp **cổng kết nối Backend riêng & quản lý đa nhà cung cấp API AI bảo mật**.

---

## 1. Cấu trúc thư mục chính

```text
.
├── server.ts                    # Máy chủ Express + API Gateway + Vite/dist
├── server/
│   ├── apiRoutes.ts             # Tuyến API chuẩn /api/v1/* (Auth, Config, AI, Models, Usage)
│   ├── aiProvider.ts            # Kiến trúc Adapter đa nhà cung cấp + mã hóa AES-256-GCM
│   ├── geminiProvider.ts        # Adapter Google Gemini API (@google/genai)
│   ├── openaiProvider.ts        # Adapter OpenAI / Tương thích OpenAI / Ollama / Tự triển khai
│   ├── authMiddleware.ts        # Xác thực scrypt, Bearer token trong bộ nhớ, phân quyền RBAC
│   ├── securityMiddleware.ts    # Che API Key, chặn SSRF, HTTP Security Headers, rate limiter
│   ├── documentService.ts       # Cache băm SHA-256, giới hạn dung lượng động, trạng thái job
│   ├── lessonPlanService.ts     # Dịch vụ nghiệp vụ đối chiếu & cập nhật giáo án qua Gateway
│   ├── analyzer.ts              # Quy trình 6 bước đối chiếu, sửa mục thiếu căn cứ, kiểm tra 3 lượt
│   ├── documentReader.ts        # Đọc DOCX, PDF, hình ảnh (hỗ trợ OCR đa phương thức)
│   ├── docxEngine.ts            # Cập nhật XML Word trực tiếp, bảo toàn định dạng gốc
│   └── exportEngine.ts          # Xuất DOCX (hoàn chỉnh / theo dõi thay đổi), báo cáo, XLSX
├── src/
│   ├── App.tsx                  # Khung ứng dụng chính (giữ Bearer token trong bộ nhớ React)
│   ├── components/
│   │   ├── OverviewSection.tsx
│   │   ├── UploadWorkspace.tsx
│   │   ├── ComparisonWorkspace.tsx
│   │   ├── VerificationExportView.tsx
│   │   └── SystemSettingsView.tsx # Giao diện Cài đặt hệ thống → Kết nối máy chủ và API
│   └── types.ts
├── .env.example                 # Mẫu biến môi trường (KHÔNG chứa khóa thật)
├── Dockerfile                   # Ảnh container sản xuất đa tầng (Node 22, non-root)
└── docker-compose.yml           # Triển khai gồm app, PostgreSQL 16 và Redis 7
```

---

## 2. Nguyên tắc bảo mật API Key

1. **Lưu trữ hoàn toàn tại Backend**: API Key chỉ đọc từ biến môi trường (`.env`) hoặc mã hóa **AES-256-GCM** trên máy chủ.
2. **Không lưu phía trình duyệt**: Ứng dụng tuyệt đối không lưu API Key hay access token trong `localStorage`, `sessionStorage` hoặc mã nguồn Frontend.
3. **Hiển thị ẩn ký tự**: Giao diện và API trạng thái chỉ trả về dạng che (ví dụ `sk-****1234`).
4. **Không ghi log/URL**: Bộ lọc `redactSecrets` tự động che khóa nhạy cảm trong thông báo lỗi; API Key chỉ truyền qua Header `Authorization: Bearer ...` hoặc SDK Backend.
5. **Fail-closed (không giả lập)**: Nếu thiếu API Key hoặc máy chủ đang ở trạng thái **NGẮT KẾT NỐI**, hệ thống báo lỗi rõ ràng bằng tiếng Việt và không tự tạo kết quả giả.
6. **Phân quyền RBAC**: Chỉ tài khoản **Quản trị viên (`admin`)** mới được sửa cấu hình, nhập/xóa API Key, chạy kiểm tra kết nối, sao lưu cấu hình và quản lý tài khoản giáo viên.

---

## 3. Cài đặt và chạy máy chủ

### Yêu cầu
- Node.js **20+** (khuyến nghị Node 22 LTS)
- Hoặc Docker & Docker Compose v2

### Bước 1: Tạo tệp biến môi trường `.env`
```bash
cp .env.example .env
```

### Bước 2: Nhập API Key và thông tin quản trị vào `.env`
```env
GEMINI_API_KEY=dien_khoa_gemini_cua_ban
ADMIN_EMAIL=admin@truonghoc.edu.vn
ADMIN_PASSCODE=MatKhauManhToiThieu12KyTu!
CONFIG_ENCRYPTION_KEY=chuoi_ngau_nhien_32_byte_tro_len

# Tùy chọn nhà cung cấp bổ sung:
OPENAI_API_KEY=
OPENAI_BASE_URL=
OLLAMA_BASE_URL=http://127.0.0.1:11434
DEFAULT_AI_PROVIDER=gemini
DEFAULT_AI_MODEL=gemini-helium
MAX_UPLOAD_MB=25
AI_TIMEOUT_MS=60000
ALLOW_LOCAL_AI_ENDPOINTS=false
```

> Lưu ý: Nếu chưa đặt `ADMIN_PASSCODE`, lần đầu mở mục **Cài đặt** ứng dụng sẽ yêu cầu tạo tài khoản Quản trị viên đầu tiên (khóa cố định ngay sau khi khởi tạo).

### Bước 3: Chạy phát triển hoặc sản xuất
```bash
npm ci
npm run build
npm run start
```
Mặc định ứng dụng lắng nghe tại `http://localhost:3000`.

---

## 4. Triển khai trên VPS bằng Docker & Docker Compose

```bash
cp .env.example .env
# Chỉnh sửa .env (đặt mật khẩu POSTGRES_PASSWORD mạnh, CONFIG_ENCRYPTION_KEY và API Key)
docker compose up -d --build
```

Kiểm tra trạng thái dịch vụ:
```bash
docker compose ps
docker compose logs -f app
```

> Khi sử dụng Ollama cài trực tiếp trên máy chủ nội bộ/VPS, đặt `ALLOW_LOCAL_AI_ENDPOINTS=true` trong `.env` và trỏ `Server URL` tới địa chỉ nội bộ (ví dụ `http://host.docker.internal:11434`). Hệ thống vẫn chặn các địa chỉ metadata đám mây (`169.254.169.254`) để chống tấn công SSRF.

---

## 5. Cấu hình tên miền và HTTPS (Reverse Proxy)

### Phương án A: Caddy (tự động cấp phát & gia hạn chứng chỉ SSL Let's Encrypt)
```caddyfile
giaoan.truonghoc.edu.vn {
    reverse_proxy 127.0.0.1:3000
}
```

### Phương án B: Nginx + Certbot
```nginx
server {
    listen 80;
    server_name giaoan.truonghoc.edu.vn;
    client_max_body_size 100M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off; # Quan trọng để stream tiến trình SSE thời gian thực
        proxy_read_timeout 300s;
    }
}
```
Sau đó chạy:
```bash
sudo certbot --nginx -d giaoan.truonghoc.edu.vn
```

---

## 6. Cập nhật / xoay vòng API Key và đổi nhà cung cấp

1. Đăng nhập tài khoản **Quản trị viên** → mở tab **Cài đặt**.
2. Chọn cấu hình cần cập nhật (hoặc bấm **Thêm mới** để tạo cấu hình vai trò `Chính`, `Dự phòng`, `Thử nghiệm`).
3. Nhập API Key mới (để trống nếu muốn giữ khóa hiện tại trên Backend) → bấm **LƯU CẤU HÌNH**.
4. Bấm **KIỂM TRA KẾT NỐI** hoặc **KIỂM TRA API** để chạy chẩn đoán 6 bước thực tế.
5. Nếu dùng đa cấu hình, bấm **Kích hoạt** để chuyển đổi nhà cung cấp. Tính năng tự động chuyển sang API dự phòng khi lỗi **mặc định tắt** để đảm bảo kiểm soát chi phí.

---

## 7. Các endpoint API Gateway chính (`/api/v1`)

| Method | Đường dẫn | Quyền | Chức năng |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/auth/status` | Công khai | Kiểm tra trạng thái khởi tạo quản trị |
| `POST` | `/api/v1/auth/setup` | Công khai (1 lần) | Tạo tài khoản Admin lần đầu (nếu chưa có `ADMIN_PASSCODE`) |
| `POST` | `/api/v1/auth/login` | Công khai | Đăng nhập nhận Bearer token |
| `GET` | `/api/v1/config/status` | Đã đăng nhập | Trạng thái kết nối (chỉ trả key đã che) |
| `GET/POST/PUT/DELETE` | `/api/v1/config/profiles` | Admin | Quản lý cấu hình đa nhà cung cấp |
| `GET` | `/api/v1/config/backup` | Admin | Xuất bản sao lưu cấu hình (không gồm API Key) |
| `GET` | `/api/v1/models` | Đã đăng nhập | Lấy danh sách model từ nhà cung cấp |
| `POST` | `/api/v1/ai/test-connection` | Admin | Chẩn đoán kết nối 6 bước thực tế |
| `POST` | `/api/v1/ai/analyze-document` | Đã đăng nhập | Phân tích một tài liệu |
| `POST` | `/api/v1/ai/compare-documents` | Đã đăng nhập | Đối chiếu giáo án cũ & nguồn mới |
| `POST` | `/api/v1/ai/update-lesson-plan` | Đã đăng nhập | Đề xuất viết lại đoạn giáo án theo nguồn |
| `POST` | `/api/v1/ai/verify-content` | Đã đăng nhập | Kiểm chứng tính nhất quán sau cập nhật |
| `GET` | `/api/v1/usage` | Đã đăng nhập | Thống kê lượt gọi, token, độ trễ (Admin xem tất cả) |

---

## 8. Sao lưu và phục hồi sự cố

- **Sao lưu cấu hình không chứa khóa mật**: Vào **Cài đặt → Sao lưu cấu hình (không gồm API Key)** để tải tệp JSON cấu trúc profile/model/timeout.
- **Sao lưu cơ sở dữ liệu PostgreSQL (khi chạy Docker Compose)**:
  ```bash
  docker exec giao-an-postgres pg_dump -U giaoan giaoan_update > backup_$(date +%F).sql
  ```
- **Phục hồi dữ liệu PostgreSQL**:
  ```bash
  cat backup_YYYY-MM-DD.sql | docker exec -i giao-an-postgres psql -U giaoan giaoan_update
  ```
- **Xử lý khi lộ API Key**:
  1. Thu hồi ngay khóa cũ trên trang nhà cung cấp (Google AI Studio / OpenAI).
  2. Bấm **NGẮT KẾT NỐI** hoặc **XÓA CẤU HÌNH** trong trang **Cài đặt**.
  3. Cập nhật khóa mới trong `.env` (hoặc giao diện Admin) và xoay vòng `CONFIG_ENCRYPTION_KEY`, sau đó khởi động lại container (`docker compose restart app`).
