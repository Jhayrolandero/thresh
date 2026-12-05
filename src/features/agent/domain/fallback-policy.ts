/**
 * When is a failed model call worth retrying on the fallback model? Pure and
 * duck-typed (no SDK imports): it reads the fields an AI SDK APICallError, a
 * Node fetch error or a provider error chunk carries.
 *
 * Yes: 429, 5xx, a "usage_limit_reached" body (any status), connection
 * failures and timeouts. No: every other 4xx (a bad request or bad key must
 * surface), and anything the caller aborted.
 */

/** What we log: a status code, "usage_limit_reached" or "connection". Never a message. */
export type FallbackReason = string;

const USAGE_LIMIT_MARKER = "usage_limit_reached";
const CONNECTION_CODE = /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_[A-Z_]*TIMEOUT)$/;
const CONNECTION_MESSAGE = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|Cannot connect|socket hang up|timed out|timeout/i;

type Loose = {
  name?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  message?: unknown;
  responseBody?: unknown;
  cause?: unknown;
  error?: unknown;
};

/** The error and its causes, outermost first (bounded: causes can loop). */
function chain(error: unknown): Loose[] {
  const links: Loose[] = [];
  let current: unknown = error;
  while (current && typeof current === "object" && links.length < 5) {
    links.push(current as Loose);
    current = (current as Loose).cause;
  }
  return links;
}

function statusOf(link: Loose): number | undefined {
  for (const value of [link.statusCode, link.status]) {
    if (typeof value === "number") return value;
  }
  // Error chunks from the proxy are plain objects like { code: 429, message }.
  return typeof link.code === "number" ? link.code : undefined;
}

function mentionsUsageLimit(link: Loose): boolean {
  const stringify = (value: unknown): string => {
    if (typeof value === "string") return value;
    try {
      return value && typeof value === "object" ? JSON.stringify(value) : "";
    } catch {
      return "";
    }
  };
  // A plain object is a provider error chunk: search all of it. An Error instance
  // carries the request (our prompt), so look only at its message and response body.
  const fields = link instanceof Error ? [link.message, (link as Loose).responseBody] : [link.message, link.responseBody, link];
  return fields.some((field) => stringify(field).includes(USAGE_LIMIT_MARKER));
}

/** The reason to fall back, or undefined to let the error surface. */
export function fallbackReason(error: unknown, abortSignal?: AbortSignal): FallbackReason | undefined {
  // The caller gave up (a user abort or its own deadline): another model won't help.
  if (abortSignal?.aborted) return undefined;
  const links = chain(error);

  if (links.some(mentionsUsageLimit)) return USAGE_LIMIT_MARKER;

  const status = links.map(statusOf).find((s) => s !== undefined);
  if (status !== undefined) return status === 429 || status >= 500 ? String(status) : undefined;

  const connection = links.some(
    (link) =>
      link.name === "AI_APICallError" ||
      (typeof link.code === "string" && CONNECTION_CODE.test(link.code)) ||
      (typeof link.message === "string" && CONNECTION_MESSAGE.test(link.message)),
  );
  return connection ? "connection" : undefined;
}
