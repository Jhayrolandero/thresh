import { handleVerify } from "@/features/auth/presentation/auth-routes";

export function POST(request: Request) {
  return handleVerify(request);
}
