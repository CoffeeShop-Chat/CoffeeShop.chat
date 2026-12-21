import {afterEach, expect, it, vi} from "vitest";
import {generateUsername} from "../../client/src/lib/usernameGenerator";

afterEach(() => vi.restoreAllMocks());

function supplyPicks(...values: number[]) {
  const draw = vi.spyOn(crypto, "getRandomValues");
  for (const value of values) draw.mockReturnValueOnce(Uint32Array.of(value));
  return draw;
}

it("allows the first option and limits long display names to 15 characters", () => {
  const width = Math.floor(2 ** 32 / 24);
  supplyPicks(0, 0, 0, 13 * width, 20 * width, 0);
  expect(generateUsername()).toBe("CoolPenguin0");
  expect(generateUsername()).toBe("StrongButterfly");
});

it("retries the unused tail for each choice and accepts the last valid value", () => {
  const wordLimit = 24 * Math.floor(2 ** 32 / 24);
  const numberLimit = 100 * Math.floor(2 ** 32 / 100);
  const draw = supplyPicks(wordLimit, wordLimit - 1, 0xffffffff, wordLimit - 1, numberLimit, numberLimit - 1);
  expect(generateUsername()).toBe("MagicDeer99");
  expect(draw).toHaveBeenCalledTimes(6);
});
