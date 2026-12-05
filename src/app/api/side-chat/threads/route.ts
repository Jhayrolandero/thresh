import { sideChatHandlers } from "@/features/agent/presentation/side-chat-route";

export function POST(request: Request) {
  return sideChatHandlers.NEW(request);
}
