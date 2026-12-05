import { sideChatContextHandler } from "@/features/agent/presentation/side-chat-context-route";

export function GET(request: Request) {
  return sideChatContextHandler(request);
}
