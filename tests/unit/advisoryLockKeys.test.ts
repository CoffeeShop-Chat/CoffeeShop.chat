/**
 * Every Postgres advisory lock key (8472013xxx) belongs to one owner. Key
 * 8472013011 was used by both the moderation pilot and the staff-alert scan,
 * so the scan (every 60 s) made the pilot's try-lock fail and silently drop
 * samples (review of the December moderation work, 2026-12-22). A key may be
 * written as a literal in one file only; other files import its constant.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

function serverFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return serverFiles(p);
    return /\.ts$/.test(e.name) ? [p] : [];
  });
}

describe("advisory lock keys", () => {
  it("each key is written in exactly one server file", () => {
    const owners = new Map<string, Set<string>>();
    for (const file of serverFiles("server")) {
      for (const key of readFileSync(file, "utf8").match(/\b8472013\d{3}\b/g) ?? []) {
        if (!owners.has(key)) owners.set(key, new Set());
        owners.get(key)!.add(file);
      }
    }
    const shared = [...owners].filter(([, files]) => files.size > 1).map(([key, files]) => `${key}: ${[...files].join(", ")}`);
    expect(shared).toEqual([]);
  });
});
