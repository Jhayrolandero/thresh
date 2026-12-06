import { describe, expect, it } from "vitest";

import { canInitiate } from "@/features/vote-drafts/domain/proposer-permission";

describe("canInitiate", () => {
  it("is true when the Squads permission bits include Propose (Initiate), whatever else they include", () => {
    for (const permissions of [1, 1 | 2, 1 | 4, 7]) expect(canInitiate(permissions), String(permissions)).toBe(true);
  });

  it("is false for a member that can only vote or execute, or has no permission", () => {
    for (const permissions of [0, 2, 4, 2 | 4]) expect(canInitiate(permissions), String(permissions)).toBe(false);
  });
});
