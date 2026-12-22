/**
 * Server-side secret lookup & redaction helper.
 * API keys are NEVER returned raw to clients, written to logs, or embedded in Frontend code.
 * On Google Cloud Run, map Secret Manager secrets directly as environment variables
 * (e.g. GEMINI_API_KEY <- secret GEMINI_SECRET_NAME, OPENAI_API_KEY <- secret OPENAI_SECRET_NAME).
 */

export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY ?? "").trim();
}

export function getOpenAIApiKey(): string {
  return (process.env.OPENAI_API_KEY ?? "").trim();
}

export function getSecretNameHint(kind: "gemini" | "openai"): string {
  if (kind === "gemini") {
    return (process.env.GEMINI_SECRET_NAME || "giao-an-update-gemini-api-key").trim();
  }
  return (process.env.OPENAI_SECRET_NAME || "giao-an-update-openai-api-key").trim();
}

export function redactSecrets(input: string): string {
  if (!input) return "";
  let output = input;
  const candidates = [
    getGeminiApiKey(),
    getOpenAIApiKey(),
    (process.env.JWT_SECRET ?? "").trim(),
    (process.env.DATABASE_URL ?? "").trim(),
  ].filter((s) => s.length >= 6);

  for (const secret of candidates) {
    output = output.split(secret).join("[REDACTED]");
  }
  // Redact generic key-like patterns
  output = output.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "sk-****");
  output = output.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "AIza****");
  return output;
}

export function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 8) return "****";
  return `${value.slice(0, 3)}****${value.slice(-4)}`;
}
