import { sideChatHandlers } from "@/features/agent/presentation/side-chat-route";

export function GET(request: Request) {
  return sideChatHandlers.GET(request);
}

export function POST(request: Request) {
  return sideChatHandlers.POST(request);
}
