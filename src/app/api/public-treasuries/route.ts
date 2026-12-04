import { handlePublicTreasuriesRequest } from "@/features/treasury/presentation/public-treasuries-route";

export function GET() {
  return handlePublicTreasuriesRequest();
}
