import {afterEach, expect, it, vi} from "vitest";
import {generateUsername} from "../../client/src/lib/usernameGenerator";

afterEach(() => vi.restoreAllMocks());

it("allows the first option and limits long display names to 15 characters", () => {
  const draw = vi.spyOn(crypto, "getRandomValues");
  for (const value of [0, 0, 0, 13, 20, 99]) draw.mockReturnValueOnce(Uint8Array.of(value));
  expect(generateUsername()).toBe("CoolPenguin0");
  expect(generateUsername()).toBe("StrongButterfly");
});

it("rejects out-of-range bytes, refills the batch and accepts each last valid index", () => {
  const draw = vi.spyOn(crypto, "getRandomValues")
    .mockReturnValueOnce(new Uint8Array(32).fill(255))
    .mockReturnValueOnce(Uint8Array.of(24, 23))
    .mockReturnValueOnce(Uint8Array.of(255, 24, 23))
    .mockReturnValueOnce(Uint8Array.of(100, 255, 99));
  expect(generateUsername()).toBe("MagicDeer99");
  expect(draw).toHaveBeenCalledTimes(4);
});
