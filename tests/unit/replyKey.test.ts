/**
 * The reply box is a one-line pill: Enter sends, and a newline never goes in
 * (it used to add a line, which the pill then cut off — walkthrough
 * 2026-12-17). While an IME is composing (e.g. Bangla input), Enter belongs
 * to the IME and must not send.
 */
import { describe, it, expect } from "vitest";
import { replyKeyAction } from "@/lib/replyKey";

describe("replyKeyAction", () => {
  it("sends on Enter", () => {
    expect(replyKeyAction({ key: "Enter", shiftKey: false, isComposing: false })).toBe("send");
  });
  it("never inserts a newline, even with Shift", () => {
    expect(replyKeyAction({ key: "Enter", shiftKey: true, isComposing: false })).toBe("send");
  });
  it("leaves Enter to an IME that is composing", () => {
    expect(replyKeyAction({ key: "Enter", shiftKey: false, isComposing: true })).toBe("default");
  });
  it("ignores other keys", () => {
    expect(replyKeyAction({ key: "a", shiftKey: false, isComposing: false })).toBe("default");
  });
});
