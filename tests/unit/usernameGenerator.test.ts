import {expect, it, vi} from "vitest";
import {generateUsername} from "../../client/src/lib/usernameGenerator";

it("keeps suggested names within the sign-up limits at the edges of the random range", () => {
  const getRandomValues = vi.spyOn(crypto, "getRandomValues");
  try {
    getRandomValues.mockReturnValueOnce(new Uint32Array(3));
    expect(generateUsername()).toBe("CoolPenguin0");
    getRandomValues.mockReturnValueOnce(new Uint32Array([0xffffffff, 0xffffffff, 0xffffffff]));
    expect(generateUsername()).toMatch(/^[A-Za-z]+[0-9]{1,2}$/);
    getRandomValues.mockReturnValueOnce(new Uint32Array([13, 20, 99]));
    expect(generateUsername()).toBe("StrongButterfly");
  } finally {
    getRandomValues.mockRestore();
  }
});
