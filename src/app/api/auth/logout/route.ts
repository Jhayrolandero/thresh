import { handleLogout } from "@/features/auth/presentation/auth-routes";

export function POST(request: Request) {
  return handleLogout(request);
}
