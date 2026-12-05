import { describe, expect, it } from "vitest";

import { describeModelError, isAbort, scrubText } from "@/features/agent/domain/model-error";

const REF = { providerId: "openrouter", modelId: "x/y" };
const KEY = "sk-or-v1-abcdef0123456789abcdef0123456789abcdef";

describe("describeModelError", () => {
  it("keeps the status code and the vendor's code and message (parsed data)", () => {
    const error = { statusCode: 429, message: "Too Many Requests", data: { error: { type: "usage_limit_reached", message: "The usage limit has been reached" } } };
    expect(describeModelError(error, REF)).toBe("openrouter:x/y: HTTP 429 usage_limit_reached: The usage limit has been reached");
  });

  it("reads the vendor error out of a JSON response body when there is no parsed data", () => {
    const error = { statusCode: 400, responseBody: JSON.stringify({ error: { code: "model_not_found", message: "no such model" } }) };
    expect(describeModelError(error, REF)).toBe("openrouter:x/y: HTTP 400 model_not_found: no such model");
  });

  it("never carries the url, the request body, headers, a key or a bearer token", () => {
    const error = {
      statusCode: 401,
      url: "http://secret-proxy.test/v1/chat",
      requestBodyValues: { messages: [{ content: "the user's private prompt" }] },
      responseHeaders: { authorization: `Bearer ${KEY}` },
      message: `Incorrect API key ${KEY} at http://secret-proxy.test/v1`,
    };
    const text = describeModelError(error, REF);
    expect(text).toContain("HTTP 401");
    for (const secret of [KEY, "secret-proxy", "private prompt", "Bearer sk"]) expect(text).not.toContain(secret);
  });

  it("shows only the name of an error with no status code (its message could hold a host)", () => {
    const error = Object.assign(new TypeError("fetch failed: connect ECONNREFUSED http://10.0.0.1:8317"), {});
    expect(describeModelError(error, REF)).toBe("openrouter:x/y: TypeError");
    expect(describeModelError("boom", REF)).toBe("openrouter:x/y: failed");
  });

  it("cuts a long vendor message", () => {
    const text = describeModelError({ statusCode: 500, data: { error: { message: "word ".repeat(200) } } }, REF);
    expect(text.length).toBeLessThanOrEqual(240);
  });
});

describe("scrubText and isAbort", () => {
  it("replaces urls and long tokens", () => {
    expect(scrubText("see https://a.test/x now")).toBe("see [url] now");
    expect(scrubText("token ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 end")).toBe("token [redacted] end");
  });

  it("redacts a masked echo of a key", () => {
    expect(scrubText("Incorrect API key provided: sk-proj-********abcd. Find it at")).toBe("Incorrect API key provided: [redacted]. Find it at");
    expect(scrubText("key sk-****wxyz bad")).toBe("key [redacted] bad");
  });

  it("an abort or a timeout is not a model failure", () => {
    expect(isAbort({ name: "AbortError" })).toBe(true);
    expect(isAbort({ name: "TimeoutError" })).toBe(true);
    expect(isAbort(new Error("x"), AbortSignal.abort())).toBe(true);
    expect(isAbort({ statusCode: 500, name: "APICallError" })).toBe(false);
  });
});
