import { describe, expect, it } from "vitest";

import { createTtlCache } from "@/features/treasury/application/ttl-cache";

describe("createTtlCache", () => {
  it("loads once per key until the entry expires", () => {
    let now = 1000;
    const cache = createTtlCache<number>({ ttlMs: 60_000, now: () => now });
    let loads = 0;
    const load = () => ++loads;

    expect(cache.get("a", load)).toBe(1);
    now += 59_999;
    expect(cache.get("a", load)).toBe(1);
    expect(cache.get("b", load)).toBe(2);
    now += 1;
    expect(cache.get("a", load)).toBe(3);
    expect(cache.get("b", load)).toBe(2);
  });

  it("peeks without loading, and not past the expiry", () => {
    let now = 0;
    const cache = createTtlCache<string>({ ttlMs: 10, now: () => now });
    expect(cache.peek("a")).toBeUndefined();
    cache.get("a", () => "a1");
    expect(cache.peek("a")).toBe("a1");
    now = 10;
    expect(cache.peek("a")).toBeUndefined();
  });

  it("keeps at most maxEntries, dropping the oldest", () => {
    const cache = createTtlCache<string>({ ttlMs: 1000, now: () => 0, maxEntries: 2 });
    cache.get("a", () => "a1");
    cache.get("b", () => "b1");
    cache.get("c", () => "c1");
    expect(cache.get("b", () => "b2")).toBe("b1");
    expect(cache.get("a", () => "a2")).toBe("a2");
  });
});
