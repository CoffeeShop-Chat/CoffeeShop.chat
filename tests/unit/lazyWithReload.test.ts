/**
 * After a deploy, a tab still running the old build fails to load a section's
 * code (the old file is gone). Instead of the error screen, reload once so the
 * tab picks up the new build — but never loop (2026-12-17).
 */
import { describe, it, expect, vi } from "vitest";
import { loadWithReload } from "@/lib/lazyWithReload";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe("loadWithReload", () => {
  it("returns the module when loading works", async () => {
    const reload = vi.fn();
    const mod = await loadWithReload(async () => ({ default: 1 }), { storage: memoryStorage(), reload, now: () => 0 });
    expect(mod).toEqual({ default: 1 });
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads the page once when a code file fails to load", async () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    const pending = loadWithReload(async () => { throw new TypeError("Failed to fetch dynamically imported module"); }, { storage, reload, now: () => 1000 });
    // It reloads and never settles (the page is going away).
    await new Promise((r) => setTimeout(r, 0));
    expect(reload).toHaveBeenCalledTimes(1);
    void pending;
  });

  it("does not reload again right after a reload: it shows the error instead", async () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    const fail = async () => { throw new TypeError("Failed to fetch dynamically imported module"); };
    void loadWithReload(fail, { storage, reload, now: () => 1000 });
    await new Promise((r) => setTimeout(r, 0));
    await expect(loadWithReload(fail, { storage, reload, now: () => 5000 })).rejects.toThrow(/dynamically imported/);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("may reload again after a while (a later deploy)", async () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    const fail = async () => { throw new TypeError("Failed to fetch dynamically imported module"); };
    void loadWithReload(fail, { storage, reload, now: () => 1000 });
    await new Promise((r) => setTimeout(r, 0));
    void loadWithReload(fail, { storage, reload, now: () => 1000 + 5 * 60 * 1000 });
    await new Promise((r) => setTimeout(r, 0));
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
