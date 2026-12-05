import { describe, expect, it } from "vitest";

import {
  CHOICE_PAGE_SIZE,
  MAX_BUTTON_LABEL,
  MORE_LABEL,
  choiceLabels,
  choicePage,
  moreData,
  parseMoreData,
  parsePickData,
  pickData,
  type ChoiceTreasury,
} from "@/features/telegram/domain/treasury-choice";

const ID = "11111111-1111-4111-8111-111111111111";
const t = (label: string, address: string, network: "mainnet" | "devnet" = "devnet"): ChoiceTreasury => ({ id: `id-${label}-${address}-${network}`, label, address, network });
const A = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const B = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";

describe("callback data", () => {
  it("round-trips and fits Telegram's 64 bytes", () => {
    expect(parsePickData(pickData(ID, 7))).toEqual({ choiceId: ID, position: 7 });
    expect(parseMoreData(moreData(ID, 16))).toEqual({ choiceId: ID, offset: 16 });
    expect(Buffer.byteLength(pickData(ID, 999))).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(moreData(ID, 999))).toBeLessThanOrEqual(64);
  });

  it("reads nothing else as a pick or a More", () => {
    expect(parsePickData("ta:" + ID + ":s")).toBeNull();
    expect(parsePickData(moreData(ID, 8))).toBeNull();
    expect(parseMoreData(pickData(ID, 8))).toBeNull();
    expect(parsePickData("tc:nope:1")).toBeNull();
  });
});

describe("choiceLabels", () => {
  it("is just the name when names differ", () => {
    expect(choiceLabels([t("Jito", A), t("Ops", B)])).toEqual(["Jito", "Ops"]);
  });

  it("adds the short address when two names are the same", () => {
    expect(choiceLabels([t("Ops", A), t("Ops", B)])).toEqual(["Ops (GAdn…bJA2)", "Ops (3dnr…LTzc)"]);
  });

  it("adds the network when the same name is on both networks, and when the same address is", () => {
    expect(choiceLabels([t("Ops", A, "mainnet"), t("Ops", B, "devnet")])).toEqual(["Ops (GAdn…bJA2 · mainnet)", "Ops (3dnr…LTzc · devnet)"]);
    expect(choiceLabels([t("Ops", A, "mainnet"), t("Ops", A, "devnet")])).toEqual(["Ops (GAdn…bJA2 · mainnet)", "Ops (GAdn…bJA2 · devnet)"]);
  });

  it("cuts only the name to fit, never the part that tells treasuries apart", () => {
    const long = "A very long treasury name that cannot fit on one button";
    const labels = choiceLabels([t(long, A), t(long, B)]);
    expect(new Set(labels).size).toBe(2);
    for (const label of labels) {
      expect(label.length).toBeLessThanOrEqual(MAX_BUTTON_LABEL);
      expect(label).toMatch(/…[^…]*\((GAdn…bJA2|3dnr…LTzc)\)$/);
    }
    expect(choiceLabels([t(long, A)])[0]).toHaveLength(MAX_BUTTON_LABEL);
  });

  it("falls back to the full address when even the short ones collide", () => {
    const x = "ABCD1111111111111111111111111111XYZW";
    const y = "ABCD2222222222222222222222222222XYZW";
    const labels = choiceLabels([t("Ops", x), t("Ops", y)]);
    expect(new Set(labels).size).toBe(2);
  });
});

describe("choicePage", () => {
  const many = Array.from({ length: 19 }, (_, i) => t(`Fund ${i}`, `${"C".repeat(40)}${String(i).padStart(2, "0")}`));

  it("shows a page and More… when there are more, then the next page, then the last with no More…", () => {
    const first = choicePage(ID, many, 0);
    expect(first).toHaveLength(CHOICE_PAGE_SIZE + 1);
    expect(first[CHOICE_PAGE_SIZE]).toEqual({ label: MORE_LABEL, data: moreData(ID, 8) });
    expect(first[0]).toEqual({ label: "Fund 0", data: pickData(ID, 0) });
    const second = choicePage(ID, many, 8);
    expect(second.slice(0, 8).map((c) => c.label)).toEqual(many.slice(8, 16).map((m) => m.label));
    expect(second[8].data).toBe(moreData(ID, 16));
    const last = choicePage(ID, many, 16);
    expect(last.map((c) => c.label)).toEqual(["Fund 16", "Fund 17", "Fund 18"]);
    expect(last[0].data).toBe(pickData(ID, 16));
  });

  it("exactly one page has no More…", () => {
    expect(choicePage(ID, many.slice(0, 8), 0)).toHaveLength(8);
  });
});
