import crypto from "crypto";
import { ingestUploadedFile, type StoredDocument } from "./documentReader.ts";
import { getGatewaySettings } from "./aiProvider.ts";
import type { DocumentCategory } from "../src/types.ts";

export interface AsyncJobStatus {
  jobId: string;
  type: "analyze" | "compare" | "rewrite" | "verify";
  state: "queued" | "running" | "completed" | "failed";
  percent: number;
  stageLabel: string;
  detail: string;
  createdAt: string;
  updatedAt: string;
  ownerEmail: string;
  result?: unknown;
  error?: string;
}

// SHA-256 content-hash extraction cache so large identical files are never re-parsed unnecessarily
const extractionCache = new Map<
  string,
  { cachedAt: number; doc: Omit<StoredDocument, "meta"> & { metaBase: StoredDocument["meta"] } }
>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CACHE_ENTRIES = 60;

// In-memory async task queue (production Docker setup can back this with Redis/BullMQ)
const jobStore = new Map<string, AsyncJobStatus>();

export function computeBufferHash(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export async function ingestDocumentWithCache(
  id: string,
  originalName: string,
  mimeType: string,
  buffer: Buffer,
  category: DocumentCategory,
  orderIndex: number
): Promise<StoredDocument & { fromCache: boolean }> {
  const maxBytes = getGatewaySettings().maxUploadMb * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw new Error(
      `Tệp "${originalName}" vượt quá giới hạn dung lượng ${getGatewaySettings().maxUploadMb} MB do quản trị viên cấu hình.`
    );
  }

  const hash = computeBufferHash(buffer);
  const cached = extractionCache.get(hash);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return {
      buffer,
      paragraphs: cached.doc.paragraphs,
      fullText: cached.doc.fullText,
      needsMultimodalOcr: cached.doc.needsMultimodalOcr,
      meta: {
        ...cached.doc.metaBase,
        id,
        name: originalName,
        category,
        orderIndex,
        wordPreservationReady: cached.doc.metaBase.format === "docx" && category === "lesson",
      },
      fromCache: true,
    };
  }

  const fresh = await ingestUploadedFile(id, originalName, mimeType, buffer, category, orderIndex);

  if (extractionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = extractionCache.keys().next().value;
    if (oldestKey) extractionCache.delete(oldestKey);
  }
  extractionCache.set(hash, {
    cachedAt: Date.now(),
    doc: {
      buffer: Buffer.alloc(0), // Do not duplicate raw bytes in cache
      paragraphs: fresh.paragraphs,
      fullText: fresh.fullText,
      needsMultimodalOcr: fresh.needsMultimodalOcr,
      metaBase: fresh.meta,
    },
  });

  return { ...fresh, fromCache: false };
}

export function createAsyncJob(
  type: AsyncJobStatus["type"],
  ownerEmail: string,
  stageLabel: string
): AsyncJobStatus {
  const now = new Date().toISOString();
  const job: AsyncJobStatus = {
    jobId: crypto.randomUUID(),
    type,
    state: "queued",
    percent: 0,
    stageLabel,
    detail: "Đang chờ xử lý...",
    createdAt: now,
    updatedAt: now,
    ownerEmail,
  };
  jobStore.set(job.jobId, job);
  if (jobStore.size > 200) {
    const oldest = jobStore.keys().next().value;
    if (oldest) jobStore.delete(oldest);
  }
  return job;
}

export function updateAsyncJob(jobId: string, patch: Partial<AsyncJobStatus>) {
  const existing = jobStore.get(jobId);
  if (!existing) return;
  Object.assign(existing, patch, { updatedAt: new Date().toISOString() });
}

export function getAsyncJob(jobId: string): AsyncJobStatus | null {
  return jobStore.get(jobId) ?? null;
}

export function clearExtractionCache() {
  extractionCache.clear();
}
