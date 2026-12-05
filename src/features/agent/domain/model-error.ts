/**
 * A short, safe note about a failed model call, for the ops page: status code and the vendor's own error
 * code and message. Never a URL (the proxy address is private), a key, a header or any part of the prompt.
 * Duck-typed so it needs no SDK import.
 */
import type { ModelRef } from "./model-role";

const MAX_NOTE_LENGTH = 240;
const MAX_VENDOR_TEXT = 160;

type ErrorLike = { name?: unknown; message?: unknown; statusCode?: unknown; data?: unknown; responseBody?: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Takes out anything that looks like a URL, a bearer token or a key, then squeezes and cuts the text. */
export function scrubText(text: string, max = MAX_VENDOR_TEXT): string {
  const clean = text
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    // Masked echoes of a key ("sk-proj-********abcd") first: the plain key pattern stops at the stars.
    .replace(/\b(?:sk|pk|key|or|ant)[-_][A-Za-z0-9_-]*\*+[A-Za-z0-9_-]*/gi, "[redacted]")
    .replace(/\b(?:sk|pk|key|or|ant)[-_][A-Za-z0-9_-]{6,}/gi, "[redacted]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function parseJson(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The { code, message } the vendor sent: {"error": {...}} in the parsed data or the body, or the body itself. */
function vendorError(error: ErrorLike): { code?: string; message?: string } {
  const body = isRecord(error.data) ? error.data : parseJson(error.responseBody);
  const inner = isRecord(body) && isRecord(body.error) ? body.error : body;
  if (!isRecord(inner)) return {};
  const code = inner.code ?? inner.type;
  return {
    code: typeof code === "string" || typeof code === "number" ? String(code) : undefined,
    message: typeof inner.message === "string" ? inner.message : undefined,
  };
}

/** Whether a failure is the caller giving up (a stop button, a timeout it set), which says nothing about the model. */
export function isAbort(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return isRecord(error) && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * "openrouter:x/y: HTTP 429 usage_limit_reached: The usage limit has been reached". An error with no status
 * code (a network failure, a bug) is shown by its name only: its message could carry a host.
 */
export function describeModelError(error: unknown, ref: ModelRef): string {
  const label = `${ref.providerId}:${ref.modelId}`;
  if (!isRecord(error)) return scrubText(`${label}: failed`, MAX_NOTE_LENGTH);
  const like = error as ErrorLike;
  if (typeof like.statusCode !== "number") {
    const name = typeof like.name === "string" ? like.name : "Error";
    return scrubText(`${label}: ${name}`, MAX_NOTE_LENGTH);
  }
  const vendor = vendorError(like);
  const detail = [vendor.code, vendor.message ?? (vendor.code ? undefined : typeof like.message === "string" ? like.message : undefined)]
    .filter((part): part is string => Boolean(part))
    .map((part) => scrubText(part))
    .join(": ");
  return scrubText(`${label}: HTTP ${like.statusCode}${detail ? ` ${detail}` : ""}`, MAX_NOTE_LENGTH);
}
