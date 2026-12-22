# GIÁO ÁN UPDATE AI – KIẾN TRÚC VERCEL FRONTEND & GOOGLE CLOUD RUN BACKEND

Ứng dụng đã được tách rõ thành hai tầng kết nối qua HTTPS REST API (`/api/v1`), giữ nguyên toàn bộ chức năng đọc DOCX/PDF/ảnh, đối chiếu SGK, sửa chữa mục thiếu căn cứ, kiểm tra 3 lượt và xuất Word/Excel bảo toàn XML gốc.

```text
VERCEL FRONTEND (React + Vite + TS)
   └── src/config/api.ts         (VITE_API_BASE_URL, kiểm tra HTTPS, chặn localhost ở Prod)
   └── src/services/apiClient.ts (Timeout, FormData, Blob, phân loại lỗi DNS/HTTPS/CORS/4xx/5xx)
   └── src/services/aiService.ts (Hàm gọi API dùng chung cho toàn bộ giao diện)
   └── src/components/DiagnosticsView.tsx (Quản trị → Chẩn đoán kết nối 7 thành phần)
          │
          ▼  HTTPS REST API (/api/v1/*)
GOOGLE CLOUD RUN BACKEND (Node.js + Express + TS)
   └── backend/src/middleware/cors.ts       (CORS_ORIGINS + VERCEL_PREVIEW_REGEX, KHÔNG dùng *)
   └── backend/src/services/secretManager.ts (Đọc GEMINI_API_KEY / OPENAI_API_KEY + ẩn bí mật)
   └── backend/src/services/aiProviders.ts   (Kiểm tra trực tiếp Gemini API & OpenAI API thật)
   └── backend/src/routes/systemRoutes.ts    (/api/v1/system/health, /api/v1/system/diagnostics)
   └── backend/src/routes/aiRoutes.ts        (/api/v1/ai/providers, /api/v1/ai/providers/test)
   └── backend/src/routes/sessionRoutes.ts   (/api/v1/session/*, /documents/upload, /analysis/start)
   └── backend/src/app.ts & backend/src/server.ts (Helmet, Rate-Limit, JSON 404, Error Handler)
   └── backend/Dockerfile & backend/package.json & backend/.env.example
```

> Lưu ý cấu trúc: Dự án dùng một nguồn giao diện Vite ở thư mục gốc (`src/`, `vercel.json`, `.env.example`) để tránh nhân đôi mã nguồn, đồng thời `backend/` có thể triển khai độc lập lên Google Cloud Run bằng `backend/Dockerfile`.

---

## 1. Triển khai Backend lên Google Cloud Run

### Bước 1: Tạo secrets trong Google Cloud Secret Manager
```bash
# Tạo secret cho Gemini API Key
printf "%s" "DIEN_GEMINI_API_KEY" | gcloud secrets create giao-an-update-gemini-api-key --data-file=-

# Tạo secret cho OpenAI API Key (nếu sử dụng)
printf "%s" "DIEN_OPENAI_API_KEY" | gcloud secrets create giao-an-update-openai-api-key --data-file=-
```

### Bước 2: Build và deploy lên Cloud Run
Chạy tại thư mục gốc repository (nơi chứa `backend/Dockerfile`, `backend/`, `server/`, `src/types.ts`):

```bash
PROJECT_ID="YOUR_GCP_PROJECT_ID"
REGION="asia-southeast1"
SERVICE_NAME="giao-an-update-ai-backend"

gcloud builds submit \
  --project "$PROJECT_ID" \
  --tag "gcr.io/$PROJECT_ID/$SERVICE_NAME:latest" \
  -f backend/Dockerfile .

gcloud run deploy "$SERVICE_NAME" \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --image "gcr.io/$PROJECT_ID/$SERVICE_NAME:latest" \
  --platform managed \
  --allow-unauthenticated \
  --memory 1Gi \
  --timeout 300 \
  --set-env-vars "NODE_ENV=production,CORS_ORIGINS=https://your-app.vercel.app,FRONTEND_APP_URL=https://your-app.vercel.app,GEMINI_SECRET_NAME=giao-an-update-gemini-api-key,OPENAI_SECRET_NAME=giao-an-update-openai-api-key" \
  --set-secrets "GEMINI_API_KEY=giao-an-update-gemini-api-key:latest,OPENAI_API_KEY=giao-an-update-openai-api-key:latest"
```

### Bước 3: Lấy URL HTTPS của Cloud Run
```bash
gcloud run services describe "$SERVICE_NAME" \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --format "value(status.url)"
```
Kiểm tra trực tiếp:
```bash
curl https://<URL-CLOUD-RUN-THUC-TE>/api/v1/system/health
```

---

## 2. Triển khai Frontend lên Vercel

1. Đẩy mã nguồn lên GitHub và Import vào **Vercel**.
2. Giữ **Root Directory** = `.` (tự nhận `vercel.json`, `vite.config.ts`, `package.json`).
3. Vào **Project Settings → Environment Variables**, thêm:
   - `VITE_API_BASE_URL` = `https://<URL-CLOUD-RUN-THUC-TE>` (đánh dấu cho **Production** và **Preview** nếu dùng chung).
   - Không thêm `GEMINI_API_KEY` hay `OPENAI_API_KEY` vào Vercel.
4. Nhấn **Deploy** (hoặc **Redeploy** mỗi khi thay đổi `VITE_API_BASE_URL`).

---

## 3. Cấu hình CORS chuẩn giữa Vercel và Cloud Run

Cập nhật biến môi trường `CORS_ORIGINS` trên Cloud Run bằng **đúng tên miền HTTPS của Vercel** (không có dấu `/` ở cuối, không dùng `*`):

```bash
gcloud run services update "$SERVICE_NAME" \
  --region "$REGION" \
  --update-env-vars "CORS_ORIGINS=https://ten-du-an.vercel.app,FRONTEND_APP_URL=https://ten-du-an.vercel.app"
```

Nếu dùng Vercel Preview URLs, đặt regex chỉ khớp đúng dự án của bạn:
```bash
--update-env-vars "VERCEL_PREVIEW_REGEX=^https://ten-du-an-[a-z0-9-]+\.vercel\.app$"
```

---

## 4. Kiểm tra kết nối & chẩn đoán lỗi thực tế

Mở mục **Chẩn đoán** trên thanh điều hướng ứng dụng để kiểm tra 7 thành phần:
1. Frontend Vercel (kiểm tra `VITE_API_BASE_URL` hợp lệ, HTTPS, không dùng localhost)
2. Backend Cloud Run (`GET /api/v1/system/health`)
3. API Gateway (`/api/v1`, CORS không wildcard, Helmet, Rate Limit)
4. PostgreSQL (nếu đặt `DATABASE_URL`)
5. Cloud Storage (nếu đặt `GCS_BUCKET_NAME`)
6. Gemini API (kiểm tra gọi thật qua `POST /api/v1/ai/providers/test`)
7. OpenAI API (kiểm tra gọi thật qua `POST /api/v1/ai/providers/test`)

> Khi chưa đặt `VITE_API_BASE_URL` trên Vercel hoặc chưa cấu hình `OPENAI_API_KEY` / `DATABASE_URL` / `GCS_BUCKET_NAME`, hệ thống báo rõ trạng thái **CHỜ CẤU HÌNH**, tuyệt đối không tạo URL giả hay báo kết nối thành công giả.
