import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The app shows "Beginning of this conversation" only when it holds the whole
// conversation. It cannot tell that from the reply alone: the server returns
// the newest CONVERSATION_HISTORY_LIMIT messages and nothing says whether there
// were more. So the app carries the same number and treats a chat that arrives
// with that many as possibly longer. The two must move together.
//
// Both files are read as text: a root test must never import from mobile/ (CI
// does not install mobile's node_modules), and server/storage.ts opens the
// database when imported.
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

describe("conversation history limit mirror", () => {
  it("mobile/src/utils/chatWindow.ts carries the same number as server/storage.ts", () => {
    const server = /^export const CONVERSATION_HISTORY_LIMIT = (\d+);$/m.exec(read("server/storage.ts"));
    const app = /^export const SERVER_HISTORY_LIMIT = (\d+);$/m.exec(read("mobile/src/utils/chatWindow.ts"));
    expect(server, "server/storage.ts must export CONVERSATION_HISTORY_LIMIT as a plain number").not.toBeNull();
    expect(app, "mobile/src/utils/chatWindow.ts must export SERVER_HISTORY_LIMIT as a plain number").not.toBeNull();
    expect(Number(app![1])).toBe(Number(server![1]));
  });
});
