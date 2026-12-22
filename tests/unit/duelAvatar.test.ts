/**
 * A person's avatar on the Duels page must match the one everywhere else
 * (walkthrough 2026-12-17: MagicPenguin43 was orange in duels, purple on the
 * Active tab — the duels page had its own colour scheme).
 */
import { describe, it, expect } from "vitest";
import { duelAvatarProps, DUELBOT_COLOR } from "@/components/duels/StampAvatar";

describe("duelAvatarProps", () => {
  it("uses the app-wide avatar (seed = username, no colour override) for people", () => {
    expect(duelAvatarProps("MagicPenguin43", false)).toEqual({ seed: "MagicPenguin43" });
  });
  it("keeps the named bots' fixed avatars", () => {
    expect(duelAvatarProps("TriviaBot", true)).toMatchObject({ seed: "TriviaBot", pattern: "bot-trivia" });
  });
  it("gives DuelBot its fixed dark tile", () => {
    expect(duelAvatarProps("DuelBot", true)).toMatchObject({ seed: "DuelBot", color: DUELBOT_COLOR });
  });
});
