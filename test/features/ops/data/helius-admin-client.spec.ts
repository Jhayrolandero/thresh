import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createHeliusAdminClient, type AdminFetchLike } from "@/features/ops/data/helius-admin-client";
import { readHeliusProjectId } from "@/features/ops/data/helius-admin-env";

const KEY = "helius-key-SECRET-789";
const PROJECT = "proj-recorded-id-456";
/** A real reply, recorded 2026-12-06 on the free plan (no key or project id inside). */
const recorded = JSON.parse(readFileSync(new URL("../../../fixtures/helius/usage-recorded-2026-12-06.json", import.meta.url), "utf8")) as Record<string, unknown>;

function clientServing(respond: () => Response) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch: AdminFetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return respond();
  };
  return { client: createHeliusAdminClient({ apiKey: KEY, projectId: PROJECT, fetch }), calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("createHeliusAdminClient.getUsage", () => {
  it("maps the recorded reply (free plan, 2026-12-06)", async () => {
    const { client, calls } = clientServing(() => json(recorded));
    expect(await client.getUsage()).toEqual({
      plan: "free",
      creditsRemaining: 998990,
      creditsLimit: 1000000,
      creditsUsed: 1010,
      enhancedApiCredits: 20,
      cycle: { start: "2026-12-02", end: "2027-01-02" },
      prepaidRemaining: null,
    });
    expect(calls[0].url).toBe(`https://admin-api.helius.xyz/v0/admin/projects/${PROJECT}/usage`);
    expect(calls[0].headers["X-Api-Key"]).toBe(KEY);
  });

  it("shows prepaid credits only when some are left, and a missing cycle as null", async () => {
    const { client } = clientServing(() => json({ ...recorded, prepaidCreditsRemaining: 500, creditCycle: null }));
    const usage = await client.getUsage();
    expect(usage.prepaidRemaining).toBe(500);
    expect(usage.cycle).toBeNull();
  });

  it("an HTTP error throws without the key in the message", async () => {
    const { client } = clientServing(() => json({ error: "nope" }, 401));
    const err = await client.getUsage().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).not.toContain(KEY);
    expect(String(err)).toContain("401");
  });

  it("a reply of the wrong shape throws with issue paths only, never a value", async () => {
    const { client } = clientServing(() => json({ creditsRemaining: "a-secret-looking-value-XYZ" }));
    const err = await client.getUsage().catch((e: unknown) => e) as Error;
    expect(err.message).toContain("creditsUsed");
    expect(err.message).not.toContain("a-secret-looking-value-XYZ");
    expect(err.message).not.toContain(KEY);
  });

  it("a network failure throws without the underlying error text", async () => {
    const client = createHeliusAdminClient({ apiKey: KEY, projectId: PROJECT, fetch: async () => { throw new Error(`boom ${KEY}`); } });
    const err = await client.getUsage().catch((e: unknown) => e) as Error;
    expect(err.message).not.toContain(KEY);
  });
});

describe("readHeliusProjectId", () => {
  it("is null when unset or blank, the trimmed id otherwise", () => {
    expect(readHeliusProjectId({})).toBeNull();
    expect(readHeliusProjectId({ HELIUS_PROJECT_ID: "   " })).toBeNull();
    expect(readHeliusProjectId({ HELIUS_PROJECT_ID: " abc " })).toBe("abc");
  });
});
