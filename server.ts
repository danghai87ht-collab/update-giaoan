import "dotenv/config";
import path from "path";
import express from "express";
import { createServer as createViteServer } from "vite";
import { attachApiErrorHandlers, createBackendApp } from "./backend/src/app.ts";

async function startServer() {
  const app = createBackendApp();
  const PORT = Number(process.env.PORT) || 3000;

  // Return JSON 404/error for any /api/* routes before SPA fallback
  app.use("/api", (_req, res) => {
    res.status(404).json({
      success: false,
      message: "Không tìm thấy API endpoint.",
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  attachApiErrorHandlers(app);

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
