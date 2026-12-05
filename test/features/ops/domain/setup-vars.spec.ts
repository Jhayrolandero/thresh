import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SETUP_VARS, describeSetup } from "@/features/ops/domain/setup-vars";

describe("Setup variables", () => {
  it("lists every variable of .env.example in its order, plus ADMIN_WALLETS", () => {
    const fromExample = readFileSync(".env.example", "utf8")
      .split("\n")
      .flatMap((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1] ?? []);
    expect([...SETUP_VARS]).toEqual(fromExample);
    expect(fromExample).toContain("ADMIN_WALLETS");
  });

  it("says set or not set (blank is not set) and nothing else about a value", () => {
    const env = { COIN_GECKO_KEY: "CG-secret-key-value-123", DATABASE_URL: "postgres://user:hunter2@host/db", SESSION_SECRET: "   ", ADMIN_WALLETS: "H4kPmaya111111111111111111111111111111v9Xe" };
    const rows = describeSetup(env);
    expect(rows.find((r) => r.name === "COIN_GECKO_KEY")).toEqual({ name: "COIN_GECKO_KEY", set: true, provider: null });
    expect(rows.find((r) => r.name === "SESSION_SECRET")?.set).toBe(false);
    expect(rows.find((r) => r.name === "CRON_SECRET")?.set).toBe(false);
    const text = JSON.stringify(rows);
    for (const value of Object.values(env)) expect(text).not.toContain(value.trim() || "never-empty");
    expect(text).not.toContain("hunter2");
  });

  it("AI_MODEL_AGENT shows only a known provider id, never the model", () => {
    expect(describeSetup({ AI_MODEL_AGENT: "proxy:gpt-6.1-sol" }).find((r) => r.name === "AI_MODEL_AGENT")).toEqual({ name: "AI_MODEL_AGENT", set: true, provider: "proxy" });
    const text = JSON.stringify(describeSetup({ AI_MODEL_AGENT: "anthropic:claude-private-model" }));
    expect(text).toContain("anthropic");
    expect(text).not.toContain("claude-private-model");
  });

  it("a value that is not provider:model, or names an unknown provider, is not echoed at all", () => {
    for (const odd of ["sk-this-is-a-key-pasted-by-mistake", "mystery:model-x", ":x", "proxy"]) {
      const row = describeSetup({ AI_MODEL_AGENT: odd }).find((r) => r.name === "AI_MODEL_AGENT");
      expect(row).toEqual({ name: "AI_MODEL_AGENT", set: true, provider: null });
      expect(JSON.stringify(describeSetup({ AI_MODEL_AGENT: odd }))).not.toContain(odd);
    }
  });

  it("no other variable gets a provider", () => {
    expect(describeSetup({ AI_MODEL_FAST: "proxy:gpt-6-luna" }).find((r) => r.name === "AI_MODEL_FAST")?.provider).toBeNull();
  });
});
