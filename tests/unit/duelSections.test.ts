// The Duels page listed every duel under "Active duels", finished ones
// included (a phone showed "Active duels · 1" above a duel marked "You lost",
// 2026-12-26). It is two sections now, on the website and in the app.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as web from "../../client/src/lib/duelSections";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
type Status = "your-turn" | "waiting" | "won" | "lost" | "draw" | "expired";
const duel = (id: string, uiStatus: Status) => ({ id, uiStatus });
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

// The app's copy is run by the app's own suite (mobile/src/utils/duelSections.test.ts):
// this job has no app packages installed, so it cannot load a file under mobile/.
// What is pinned here instead is that the two copies are the same code.
for (const [name, lib] of [["website", web]] as const) {
  describe(`splitDuels (${name})`, () => {
    it("in play = your turn first, then waiting; finished = everything that is over", () => {
      const { inPlay, finished } = lib.splitDuels([
        duel("lost", "lost"), duel("wait1", "waiting"), duel("turn1", "your-turn"), duel("won", "won"),
        duel("turn2", "your-turn"), duel("draw", "draw"), duel("wait2", "waiting"), duel("expired", "expired"),
      ]);
      expect(ids(inPlay)).toEqual(["turn1", "turn2", "wait1", "wait2"]);
      expect(ids(finished)).toEqual(["lost", "won", "draw", "expired"]);
    });

    it("the phone's case: one lost duel is finished, and nothing is in play", () => {
      const { inPlay, finished } = lib.splitDuels([duel("a", "lost")]);
      expect(inPlay).toEqual([]);
      expect(ids(finished)).toEqual(["a"]);
    });

    it("no duels: both empty", () => {
      expect(lib.splitDuels([])).toEqual({ inPlay: [], finished: [] });
    });
  });

  describe(`foldFinished (${name})`, () => {
    const many = Array.from({ length: 14 }, (_, i) => duel(`f${i}`, "won"));
    it("shows the five newest and says how many there are", () => {
      const { rows, hiddenTotal } = lib.foldFinished(many, false);
      expect(ids(rows)).toEqual(["f0", "f1", "f2", "f3", "f4"]);
      expect(hiddenTotal).toBe(14);
    });
    it("shows all of them once asked", () => {
      const { rows, hiddenTotal } = lib.foldFinished(many, true);
      expect(rows.length).toBe(14);
      expect(hiddenTotal).toBeNull();
    });
    it("five or fewer are never folded", () => {
      expect(lib.foldFinished(many.slice(0, 5), false)).toEqual({ rows: many.slice(0, 5), hiddenTotal: null });
      expect(lib.FINISHED_FOLD).toBe(5);
    });
  });
}

describe("the app's copy is the website's code", () => {
  // Everything after the header comment, with quote style evened out.
  const code = (file: string) => read(file).replace(/^(\/\/.*\n)+/, "").replace(/'/g, '"').trim();
  it("mobile/src/utils/duelSections.ts mirrors client/src/lib/duelSections.ts", () => {
    expect(code("mobile/src/utils/duelSections.ts")).toBe(code("client/src/lib/duelSections.ts"));
    expect(code("client/src/lib/duelSections.ts")).toContain("export function splitDuels");
  });
});

describe("the Duels pages use the two sections", () => {
  for (const file of ["client/src/pages/duels.tsx", "mobile/src/screens/main/DuelsHubScreen.tsx"]) {
    it(file, () => {
      const text = read(file);
      expect(text).toMatch(/splitDuels\(duels\)/);
      expect(text).toMatch(/foldFinished\(finished, showAllFinished\)/);
      expect(text).toContain("duels-in-play");
      expect(text).toContain("duels-finished");
      expect(text).toContain("duels-show-all");
      // No heading calls a list with finished duels in it "active".
      expect(text).not.toMatch(/label="active duels"|>active duels</);
    });
  }
});
