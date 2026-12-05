import { describe, expect, it } from "vitest";

import { FOLLOW_THRESHOLD_PX, isNearBottom } from "@/features/agent/presentation/scroll-follow";

const box = (scrollTop: number) => ({ scrollHeight: 1000, clientHeight: 400, scrollTop });

describe("isNearBottom", () => {
  it("is true at the bottom and within the threshold of it", () => {
    expect(isNearBottom(box(600))).toBe(true);
    expect(isNearBottom(box(600 - FOLLOW_THRESHOLD_PX))).toBe(true);
  });

  it("is false once the reader scrolled up past the threshold", () => {
    expect(isNearBottom(box(600 - FOLLOW_THRESHOLD_PX - 1))).toBe(false);
    expect(isNearBottom(box(0))).toBe(false);
  });

  it("a box that fits without scrolling is at its bottom", () => {
    expect(isNearBottom({ scrollHeight: 300, clientHeight: 400, scrollTop: 0 })).toBe(true);
  });

  it("takes its own threshold", () => {
    expect(isNearBottom(box(500), 100)).toBe(true);
    expect(isNearBottom(box(500), 99)).toBe(false);
  });
});
