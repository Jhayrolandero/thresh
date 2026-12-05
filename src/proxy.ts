import { NextResponse, type NextRequest } from "next/server";

import { readSessionSecret } from "@/features/auth/data/auth-env";
import { SESSION_COOKIE } from "@/features/auth/domain/login";
import { isAdminCookie } from "@/features/ops/application/admin-request";

/** A path no route has: rewriting there answers with the app's own 404 page and a real 404 status. */
const MISSING = "/_admin-not-found";

/**
 * /admin and what is under it are for operators only. A page that calls notFound() while it streams
 * still answers 200, so this answers 404 before anything renders. It is a second layer: the page and
 * every admin action check again (requireAdmin).
 */
export function proxy(request: NextRequest) {
  const admin = isAdminCookie(request.cookies.get(SESSION_COOKIE)?.value, { sessionSecret: readSessionSecret(), adminWallets: process.env.ADMIN_WALLETS }, Date.now());
  if (admin) return NextResponse.next();
  return NextResponse.rewrite(new URL(MISSING, request.url));
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
