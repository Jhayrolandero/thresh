import { describe, expect, it } from "vitest";

import { ADMIN_NAV_GROUPS, pickActiveId } from "@/features/ops/domain/admin-nav";

const tops = [
  { id: "a", top: -400 },
  { id: "b", top: 20 },
  { id: "c", top: 500 },
];

describe("pickActiveId", () => {
  it("is the last section that has reached the line", () => {
    expect(pickActiveId(tops, 100)).toBe("b");
    expect(pickActiveId(tops, 600)).toBe("c");
  });
  it("is the first section before any reaches the line", () => {
    expect(pickActiveId([{ id: "a", top: 300 }, { id: "b", top: 900 }], 100)).toBe("a");
  });
  it("is the last section at the bottom of the page", () => {
    expect(pickActiveId(tops, 100, true)).toBe("c");
  });
  it("is null with no sections", () => {
    expect(pickActiveId([], 100)).toBeNull();
  });
});

describe("ADMIN_NAV_GROUPS", () => {
  it("lists eleven unique anchors in People, Running, Config order", () => {
    const ids = ADMIN_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
    expect(ADMIN_NAV_GROUPS.map((g) => g.label)).toEqual(["People", "Running", "Config"]);
    expect(new Set(ids).size).toBe(11);
  });
});
