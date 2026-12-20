/**
 * How a chat message goes out. Over the WebSocket when it is up. When it is
 * down, a chat with a person still works through POST /api/messages (the
 * server delivers it live or by push); the bots reply only over the socket,
 * so a bot chat waits for the connection.
 */
export type ChatSendRoute = "socket" | "http" | "blocked";

export function chatSendRoute(opts: { isConnected: boolean; isBotChat: boolean }): ChatSendRoute {
  if (opts.isConnected) return "socket";
  return opts.isBotChat ? "blocked" : "http";
}
