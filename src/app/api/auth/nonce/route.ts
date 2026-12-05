import { handleNonce } from "@/features/auth/presentation/auth-routes";

export function POST(request: Request) {
  return handleNonce(request);
}
