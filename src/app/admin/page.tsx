import type { Metadata } from "next";

import { AdminPage } from "@/features/ops/presentation/admin-page";

export const metadata: Metadata = { title: "Admin · Thresh", robots: { index: false, follow: false } };

export default function Admin({ searchParams }: PageProps<"/admin">) {
  return <AdminPage searchParams={searchParams} />;
}
