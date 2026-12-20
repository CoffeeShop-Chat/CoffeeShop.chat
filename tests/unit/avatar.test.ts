/**
 * Every stamp avatar gets a solid colour. The colour index used a signed shift
 * (`h >> 8`), so for hashes at or above 2^31 it went negative, PALETTE[-n] was
 * undefined, and about half of all avatars rendered as a bare pattern on a
 * transparent tile (seen in the admin Users table, 2026-12-16).
 */
import { describe, it, expect } from "vitest";
import { avatarFor } from "../../client/src/lib/avatar";

describe("avatarFor", () => {
  it("gives every seed a colour from the palette", () => {
    const missing: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const seed = `user_${i}`;
      if (!/^#[0-9A-F]{6}$/i.test(avatarFor(seed).color ?? "")) missing.push(seed);
    }
    expect(missing).toEqual([]);
  });

  it("colours the usernames from the admin table that showed no colour", () => {
    for (const name of ["StrongSnake25", "MagicPenguin43", "BoldLion78", "GentleDeer35"]) {
      expect(avatarFor(name).color).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it("stays deterministic", () => {
    expect(avatarFor("StrongPhoenix13")).toEqual(avatarFor("StrongPhoenix13"));
  });
});
