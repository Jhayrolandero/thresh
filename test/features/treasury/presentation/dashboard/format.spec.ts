import { describe, expect, it } from "vitest";

import { chartPaths } from "@/features/treasury/presentation/dashboard/chart-path";
import { formatAmount, formatPct, formatUsd, formatUtcTime } from "@/features/treasury/presentation/dashboard/format";

describe("formatUsd", () => {
  it("rounds to dollars from 1,000, cents from 1, and keeps two significant digits below", () => {
    expect(formatUsd(3338264.574)).toBe("$3,338,265");
    expect(formatUsd(999.5)).toBe("$999.50");
    expect(formatUsd(0.67)).toBe("$0.67");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(0)).toBe("$0");
  });
});

describe("formatPct", () => {
  it("uses a real minus, an explicit plus on request, and no sign on zero", () => {
    expect(formatPct(-2.34)).toBe("−2.3%");
    expect(formatPct(4.06, { sign: true })).toBe("+4.1%");
    expect(formatPct(4.06)).toBe("4.1%");
    expect(formatPct(-0.01, { sign: true })).toBe("0.0%");
    expect(formatPct(36.4, { digits: 0 })).toBe("36%");
  });
});

describe("formatAmount and formatUtcTime", () => {
  it("formats token amounts and UTC clock times", () => {
    expect(formatAmount(4000)).toBe("4,000");
    expect(formatAmount(12.3456)).toBe("12.35");
    expect(formatAmount(0.001234)).toBe("0.00123");
    expect(formatUtcTime(Date.parse("2026-12-04T14:02:59Z"))).toBe("14:02 UTC");
  });
});

describe("chartPaths", () => {
  it("puts the high at the top and closes the area along the bottom", () => {
    const { line, area } = chartPaths([
      { t: 0, v: 10 },
      { t: 1, v: 30 },
    ]);
    expect(line).toBe("0.0,92.0 400.0,8.0");
    expect(area).toBe("0,100 0.0,92.0 400.0,8.0 400,100");
  });
  it("draws a flat series in the middle and nothing for no points", () => {
    expect(chartPaths([{ t: 0, v: 5 }, { t: 1, v: 5 }]).line).toBe("0.0,50.0 400.0,50.0");
    expect(chartPaths([])).toEqual({ line: "", area: "" });
  });
});
