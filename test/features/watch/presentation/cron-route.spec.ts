import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runTick = vi.hoisted(() => vi.fn());
vi.mock("@/features/watch/application/server-watch", () => ({ runServerWatchTick: runTick }));

import { handleCronRequest } from "@/features/watch/presentation/cron-route";

const request = (auth?: string) => new Request("http://localhost/api/cron/watch", { headers: auth ? { authorization: auth } : {} });
const summary = { startedAt: 1, durationMs: 2, treasuries: [] };

describe("GET /api/cron/watch", () => {
  beforeEach(() => {
    runTick.mockReset();
  });
  afterEach(() => void delete process.env.CRON_SECRET);

  it("refuses everyone while CRON_SECRET is unset or empty", async () => {
    expect((await handleCronRequest(request("Bearer anything"))).status).toBe(401);
    process.env.CRON_SECRET = "  ";
    expect((await handleCronRequest(request("Bearer "))).status).toBe(401);
    expect((await handleCronRequest(request("Bearer  "))).status).toBe(401);
    expect(runTick).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong bearer token, and runs no tick", async () => {
    process.env.CRON_SECRET = "s3cret-value";
    for (const auth of [undefined, "s3cret-value", "Basic s3cret-value", "Bearer wrong", "Bearer s3cret-valu", "Bearer s3cret-value2"]) {
      expect((await handleCronRequest(request(auth))).status).toBe(401);
    }
    expect(runTick).not.toHaveBeenCalled();
  });

  it("runs one tick for the right token and returns its summary", async () => {
    process.env.CRON_SECRET = "s3cret-value";
    runTick.mockResolvedValue(summary);
    const response = await handleCronRequest(request("Bearer s3cret-value"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    expect(runTick).toHaveBeenCalledTimes(1);
  });

  it("answers 500 with no detail when the tick itself fails", async () => {
    process.env.CRON_SECRET = "s3cret-value";
    runTick.mockImplementation(async () => {
      throw new Error("postgres://u:p@h/db");
    });
    const response = await handleCronRequest(request("Bearer s3cret-value"));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("postgres");
  });
});
