import { connection } from "next/server";

import { readAdminWallet } from "../application/server-admin";
import { AdminSidebarLink } from "./admin-sidebar-link";

/** The Admin entry under a divider, for operators only. It reads the session on the server, outside the treasuries list (which returns early when there is nothing to list). */
export async function AdminSidebarEntry() {
  await connection();
  if ((await readAdminWallet()) === null) return null;
  return (
    <>
      <div className="mx-3 my-2.5 h-px bg-border" aria-hidden />
      <AdminSidebarLink />
    </>
  );
}
