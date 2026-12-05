import { APICallError } from "ai";
import { describe, expect, it } from "vitest";

import { fallbackReason } from "@/features/agent/domain/fallback-policy";

const apiError = (statusCode?: number, responseBody?: string, cause?: unknown) =>
  new APICallError({ message: "failed", url: "http://x.test", requestBodyValues: {}, statusCode, responseBody, cause });

describe("fallbackReason", () => {
  it("falls back on 429 and any 5xx", () => {
    expect(fallbackReason(apiError(429))).toBe("429");
    expect(fallbackReason(apiError(500))).toBe("500");
    expect(fallbackReason(apiError(503))).toBe("503");
  });

  it("falls back on the proxy's usage_limit_reached body, whatever the status", () => {
    const body = JSON.stringify({ error: { type: "usage_limit_reached" } });
    expect(fallbackReason(apiError(429, body))).toBe("usage_limit_reached");
    expect(fallbackReason(apiError(403, body))).toBe("usage_limit_reached");
  });

  it("recognises usage_limit_reached in an error chunk object", () => {
    expect(fallbackReason({ message: "x", type: "usage_limit_reached" , error: { type: "usage_limit_reached" } })).toBe("usage_limit_reached");
  });

  it("falls back when the provider cannot be reached", () => {
    expect(fallbackReason(apiError(undefined, undefined, Object.assign(new Error("x"), { code: "ECONNREFUSED" })))).toBe("connection");
    expect(fallbackReason(new Error("connect ECONNREFUSED 127.0.0.1:8317"))).toBe("connection");
    expect(fallbackReason(Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } }))).toBe("connection");
  });

  it("does not fall back on other 4xx, so a bad request or key surfaces", () => {
    for (const status of [400, 401, 403, 404, 422]) {
      expect(fallbackReason(apiError(status, "{\"error\":\"bad\"}"))).toBeUndefined();
    }
  });

  it("does not fall back on unrelated errors", () => {
    expect(fallbackReason(new Error("schema mismatch"))).toBeUndefined();
    expect(fallbackReason("boom")).toBeUndefined();
    expect(fallbackReason(undefined)).toBeUndefined();
  });

  it("does not fall back once the caller aborted", () => {
    const controller = new AbortController();
    controller.abort();
    expect(fallbackReason(apiError(503), controller.signal)).toBeUndefined();
  });

  it("returns a status or marker only, never message text", () => {
    const reason = fallbackReason(apiError(429, "sk-secret-in-body"));
    expect(reason).toBe("429");
  });
});
