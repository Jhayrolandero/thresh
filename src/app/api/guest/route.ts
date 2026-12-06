import { handleGuest } from "@/features/auth/presentation/guest-route";

export function POST(request: Request) {
  return handleGuest(request);
}
