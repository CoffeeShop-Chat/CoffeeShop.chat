import { describe, it, expect } from "vitest";
import { chatSendRoute } from "@/lib/chatSendRoute";

// A live-site check (2026-12-16) left chat stuck on "Connection failed -
// Refresh page" with sending disabled. Chats with people can still go through
// POST /api/messages while the socket is down; the bots answer only over the
// socket, so a bot chat waits for it.
describe("chatSendRoute", () => {
  it("uses the socket when it is connected", () => {
    expect(chatSendRoute({ isConnected: true, isBotChat: false })).toBe("socket");
    expect(chatSendRoute({ isConnected: true, isBotChat: true })).toBe("socket");
  });
  it("falls back to the API for a chat with a person", () => {
    expect(chatSendRoute({ isConnected: false, isBotChat: false })).toBe("http");
  });
  it("waits for the socket in a bot chat", () => {
    expect(chatSendRoute({ isConnected: false, isBotChat: true })).toBe("blocked");
  });
});
