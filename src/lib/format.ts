import type { ChangeStatus, DecisionState } from "../types.ts";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTimeVi(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

export function getStatusLabel(status: ChangeStatus): string {
  switch (status) {
    case "updated":
      return "Có thay đổi";
    case "replace_suggested":
      return "Đề xuất thay thế";
    case "unverified":
      return "Chưa đủ căn cứ";
    default:
      return "Giữ nguyên";
  }
}

export function getDecisionLabel(decision: DecisionState): string {
  switch (decision) {
    case "accepted":
      return "Đã chấp nhận";
    case "edited":
      return "Đã sửa";
    case "rejected":
      return "Đã từ chối";
    default:
      return "Chờ duyệt";
  }
}

export async function triggerFileDownload(
  url: string,
  fallbackName: string
): Promise<{
  ok: boolean;
  appliedChanges?: string | null;
  preservedOriginal?: string | null;
  error?: string;
}> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      let msg = "Không thể tải tệp xuất.";
      try {
        const body = await res.json();
        if (body?.error || body?.message) msg = body.error || body.message;
      } catch {
        // ignore JSON parse error
      }
      return { ok: false, error: msg };
    }

    const appliedChanges = res.headers.get("X-Applied-Changes");
    const preservedOriginal = res.headers.get("X-Preserved-Original");
    const disposition = res.headers.get("Content-Disposition") ?? "";
    let filename = fallbackName;

    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8Match?.[1]) {
      try {
        filename = decodeURIComponent(utf8Match[1]);
      } catch {
        filename = fallbackName;
      }
    } else {
      const asciiMatch = disposition.match(/filename="([^"]+)"/i);
      if (asciiMatch?.[1]) filename = asciiMatch[1];
    }

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);

    return { ok: true, appliedChanges, preservedOriginal };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Lỗi kết nối khi xuất tệp.",
    };
  }
}
