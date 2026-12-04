import { handleOnboardRequest } from "@/features/agent/presentation/onboard-route";

export function POST(request: Request) {
  return handleOnboardRequest(request);
}
