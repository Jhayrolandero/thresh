import { handleStatusRequest } from "@/features/treasury/presentation/status-route";

export function GET(request: Request) {
  return handleStatusRequest(request);
}
