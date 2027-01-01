import { describe, expect, it } from "vitest";
import { withoutArrived } from "@/lib/stillSending";

// A message whose confirmation was lost with the connection stood in the chat
// twice after the reconnect: once as sent, once from the reloaded history
// (found 2027-01-01). The app has the same rule (mobile/src/utils/stillSending.ts).
const row = (id: string, content: string, senderId = "me") => ({ id, senderId, content });
const seen = (...ids: string[]) => new Set(ids);

describe("withoutArrived", () => {
  it("returns the same list when nothing is being sent or nothing new was loaded", () => {
    const own = [row("a", "hi")];
    expect(withoutArrived(own, [row("a", "hi"), row("b", "hi")], seen("a"))).toBe(own);
    const sending = [row("temp-1", "hi")];
    expect(withoutArrived(sending, [row("a", "hi")], seen("a"))).toBe(sending);
  });
  it("drops the temporary row once the history holds the message", () => {
    expect(withoutArrived([row("x", "hey"), row("temp-1", "hi")], [row("a", "hi"), row("b", "hi")], seen("a")))
      .toEqual([row("x", "hey")]);
  });
  it("does not take the other person saying the same for it", () => {
    const sending = [row("temp-1", "3")];
    expect(withoutArrived(sending, [row("b", "3", "them")], seen())).toBe(sending);
  });
  it("drops one temporary row for each that arrived, and none for a confirmed one", () => {
    const list = [row("temp-1", "3"), row("temp-2", "3")];
    expect(withoutArrived(list, [row("a", "3")], seen()).map((m) => m.id)).toEqual(["temp-2"]);
    const confirmed = [row("a", "3"), row("temp-2", "3")];
    expect(withoutArrived(confirmed, [row("a", "3")], seen())).toBe(confirmed);
  });
});
