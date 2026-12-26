// "Play DuelBot" lived only inside the Duels page's empty state, so an account
// with one duel in its list could never start a practice round again (founder,
// 2026-12-26: there on the emulator, missing on both phones). Web and app.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

describe("Play DuelBot stays on the Duels page once the list has duels", () => {
  it("web", () => {
    const page = read("client/src/pages/duels.tsx");
    expect(page.match(/data-testid="duels-play-bot"/g)?.length).toBe(2);
    expect(page).toMatch(/\{duels\.length > 0 && \(\s*<GhostButton data-testid="duels-play-bot"[^>]*onClick=\{\(\) => startDuel\(\{ vsBot: true \}\)\}/);
  });
  it("app", () => {
    const screen = read("mobile/src/screens/main/DuelsHubScreen.tsx");
    expect(screen.match(/testID="duels-play-bot"/g)?.length).toBe(2);
    expect(screen).toMatch(/\{duels\.length > 0 && \(\s*<TouchableOpacity\s+testID="duels-play-bot"[\s\S]{0,200}?onPress=\{playBot\}/);
  });
});
