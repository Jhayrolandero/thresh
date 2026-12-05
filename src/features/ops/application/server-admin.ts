import "server-only";

import { notFound } from "next/navigation";

import { readServerSession } from "@/features/auth/application/server-auth";

import { createReadAdminWallet, createRequireAdmin } from "./require-admin";

const gate = { session: readServerSession, adminWallets: () => process.env.ADMIN_WALLETS, notFound };

/** The operator check: the page and every admin action call this first (a non-admin gets a 404). */
export const requireAdmin = createRequireAdmin(gate);

/** The operator wallet of this request, or null: decides whether the Admin links show. */
export const readAdminWallet = createReadAdminWallet(gate);
