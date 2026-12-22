import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { CorsOriginError, corsMiddleware } from "./middleware/cors.ts";
import { systemRoutes } from "./routes/systemRoutes.ts";
import { aiRoutes } from "./routes/aiRoutes.ts";
import {
  analysisRoutes,
  documentRoutes,
  lessonPlanRoutes,
  sessionRoutes,
} from "./routes/sessionRoutes.ts";
import { redactSecrets } from "./services/secretManager.ts";

export function createBackendApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(
    helmet({
      // Allow Google Fonts, Vite dev modules, and cross-origin Vercel -> Cloud Run API calls
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
      crossOriginEmbedderPolicy: false,
    })
  );

  // Strict CORS MUST run before all API routes
  app.use(corsMiddleware);

  app.use(express.json({ limit: "2mb" }));

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      message: "Máy chủ nhận quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
    },
  });

  app.use("/api/v1", apiLimiter);

  // Primary versioned API routes
  app.use("/api/v1/system", systemRoutes);
  app.use("/api/v1/ai", aiRoutes);
  app.use("/api/v1/documents", documentRoutes);
  app.use("/api/v1/analysis", analysisRoutes);
  app.use("/api/v1/lesson-plans", lessonPlanRoutes);
  app.use("/api/v1/session", sessionRoutes);

  // Backward-compatible alias for /api/session while migrating to /api/v1/session
  app.use("/api/session", sessionRoutes);

  return app;
}

export function attachApiErrorHandlers(app: express.Express) {
  app.use("/api", (_req, res) => {
    res.status(404).json({
      success: false,
      message: "Không tìm thấy API endpoint.",
    });
  });

  app.use((error: Error & { status?: number; code?: string }, req: Request, res: Response, next: NextFunction) => {
    console.error("Backend error:", {
      path: req.path,
      code: error.code,
      message: redactSecrets(error.message || "Unknown error"),
    });

    if (res.headersSent) {
      next(error);
      return;
    }

    if (error instanceof CorsOriginError || error.code === "CORS_ORIGIN_DENIED") {
      res.status(403).json({
        success: false,
        code: "CORS_ORIGIN_DENIED",
        message: redactSecrets(error.message),
      });
      return;
    }

    const status = typeof error.status === "number" && error.status >= 400 ? error.status : 500;
    res.status(status).json({
      success: false,
      message: status === 500 ? "Máy chủ gặp lỗi xử lý yêu cầu." : redactSecrets(error.message),
    });
  });
}

const app = createBackendApp();
export default app;
