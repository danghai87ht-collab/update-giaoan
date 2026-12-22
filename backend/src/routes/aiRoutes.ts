import { Router } from "express";
import {
  getAIProvidersSummary,
  testAIProviderLive,
  type AIProviderId,
} from "../services/aiProviders.ts";

export const aiRoutes = Router();

aiRoutes.get("/providers", (_req, res) => {
  res.status(200).json(getAIProvidersSummary());
});

aiRoutes.post("/providers/test", async (req, res) => {
  const raw = String(req.body?.provider ?? "").trim().toLowerCase();
  if (raw !== "gemini" && raw !== "openai") {
    res.status(400).json({
      success: false,
      message: 'Nhà cung cấp không hợp lệ. Chỉ chấp nhận "gemini" hoặc "openai".',
    });
    return;
  }

  const result = await testAIProviderLive(raw as AIProviderId);
  res.status(200).json(result);
});
