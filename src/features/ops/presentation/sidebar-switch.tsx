"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/** Picks between two server-rendered sidebars by route: the operator one on /admin, the treasuries list elsewhere. */
export function SidebarSwitch({ normal, operator }: { normal: ReactNode; operator: ReactNode }) {
  return usePathname() === "/admin" ? operator : normal;
}
