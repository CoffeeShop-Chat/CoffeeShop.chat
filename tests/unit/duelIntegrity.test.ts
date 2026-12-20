import { it, expect } from "vitest";
import { observePlayer } from "../../server/duelIntegrity";

it("requires a sample across games and never penalizes knowledge alone", () => {
  const player = {player:"p", duels:6, answers:42, correct:42, categories:5, opponents:4, fast:0, spread:1200, ranked:4};
  expect(observePlayer(player)).toBe(0);
  expect(observePlayer({...player, fast:30, duels:4})).toBe(0);
  expect(observePlayer({...player, fast:30, answers:24})).toBe(0);
  expect(observePlayer({...player, fast:30, spread:50})).toBe(90);
});
