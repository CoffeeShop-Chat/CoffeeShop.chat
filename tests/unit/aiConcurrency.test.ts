import { describe, it, expect } from "vitest";
import { mapLimit, createLimiter } from "../../server/ai/concurrency";

describe("mapLimit", () => {
  it("preserves input order regardless of completion order", async () => {
    // Earlier items resolve later → output must still be in input order.
    const out = await mapLimit([30, 10, 20], 3, (ms, i) =>
      new Promise<number>((r) => setTimeout(() => r(i), ms)));
    expect(out).toEqual([0, 1, 2]);
  });

  it("never exceeds the concurrency limit", async () => {
    let inFlight = 0, maxSeen = 0;
    await mapLimit(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      inFlight++; maxSeen = Math.max(maxSeen, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
    });
    expect(maxSeen).toBeLessThanOrEqual(4);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 8, async () => 1)).toEqual([]);
  });
});

describe("createLimiter", () => {
  it("caps concurrent calls at the limit (e.g. 6 vs 3 per provider)", async () => {
    const gate = createLimiter(3);
    let inFlight = 0, maxSeen = 0;
    await Promise.all(Array.from({ length: 15 }, () => gate(async () => {
      inFlight++; maxSeen = Math.max(maxSeen, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
    })));
    expect(maxSeen).toBeLessThanOrEqual(3);
  });

  it("releases a slot even when the wrapped call rejects", async () => {
    const gate = createLimiter(1);
    await expect(gate(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    // If the slot leaked, this second call would hang forever.
    await expect(gate(() => Promise.resolve("ok"))).resolves.toBe("ok");
  });
});
