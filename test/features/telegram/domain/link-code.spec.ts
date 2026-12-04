import { describe, expect, it } from "vitest";

import { LINK_CODE_TTL_MS, generateLinkCode, linkCommand, parseLinkCode, startGroupLink } from "@/features/telegram/domain/link-code";

const fixed = (bytes: number[]) => () => Uint8Array.from(bytes);

describe("link codes", () => {
  it("looks like 7GK2-4821: four letters or digits, a dash, four digits", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateLinkCode((n) => crypto.getRandomValues(new Uint8Array(n)));
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[0-9]{4}$/);
    }
  });

  it("draws from the bytes it is given, skipping the ones that would favour a character", () => {
    // 32 letters-and-digits: every byte is usable. 10 digits: 250..255 are skipped.
    expect(generateLinkCode(fixed([0, 1, 2, 3, 0, 1, 2, 3]))).toBe("ABCD-0123");
    const calls = [[0, 1, 2, 3, 0, 0, 0, 0], [255, 252, 4, 5, 6, 7, 0, 0]];
    expect(generateLinkCode(() => Uint8Array.from(calls.shift() ?? []))).toBe("ABCD-4567");
  });

  it("is valid for 10 minutes", () => {
    expect(LINK_CODE_TTL_MS).toBe(600_000);
  });

  it("parses what a member typed: case, spaces and a missing dash are forgiven", () => {
    expect(parseLinkCode("7GK2-4821")).toBe("7GK2-4821");
    expect(parseLinkCode("  7gk2-4821 ")).toBe("7GK2-4821");
    expect(parseLinkCode("7GK24821")).toBe("7GK2-4821");
  });

  it("rejects anything not shaped like a code", () => {
    for (const text of ["", undefined, "hello", "7GK2-48", "7GK2-4821 extra", "7GK2_4821", "../etc"]) {
      expect(parseLinkCode(text)).toBeNull();
    }
  });

  it("builds the deep link and the fallback command", () => {
    expect(startGroupLink("thresh_treasury_bot", "7GK2-4821")).toBe("https://t.me/thresh_treasury_bot?startgroup=7GK2-4821");
    expect(linkCommand("7GK2-4821")).toBe("/link 7GK2-4821");
  });
});
