import { BellIcon, HistoryIcon, LayoutDashboardIcon, ListChecksIcon, type LucideIcon } from "lucide-react";

export type Tab = { label: string; segment: string; icon: LucideIcon; membersOnly?: boolean };

export const TABS: Tab[] = [
  { label: "Dashboard", segment: "", icon: LayoutDashboardIcon },
  { label: "Rules", segment: "/rules", icon: ListChecksIcon, membersOnly: true },
  { label: "Alerts", segment: "/alerts", icon: BellIcon, membersOnly: true },
  { label: "History", segment: "/history", icon: HistoryIcon, membersOnly: true },
];

/** The tabs a visitor sees: the members-only ones only for a member of the treasury's Squad. */
export const visibleTabs = (isMember: boolean, tabs: Tab[] = TABS): Tab[] => tabs.filter((tab) => isMember || !tab.membersOnly);
