import { describe, expect, it } from "vitest";

import { TABS, visibleTabs } from "@/features/shell/presentation/tabs";

describe("treasury tabs", () => {
  it("shows Dashboard · Rules · Alerts · History to a member, History after Alerts", () => {
    expect(visibleTabs(true).map((t) => t.label)).toEqual(["Dashboard", "Rules", "Alerts", "History"]);
    expect(TABS.find((t) => t.label === "History")).toMatchObject({ segment: "/history", membersOnly: true });
  });

  it("hides History, with Rules and Alerts, from anyone who is not a member", () => {
    expect(visibleTabs(false).map((t) => t.label)).toEqual(["Dashboard"]);
  });
});
