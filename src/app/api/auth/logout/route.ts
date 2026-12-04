import { handleLogout } from "@/features/auth/presentation/auth-routes";

export function POST() {
  return handleLogout();
}
