// Bounded-concurrency map: runs `fn` over `items` with at most `limit` calls in
// flight at once, preserving input order in the results array. Used to fan out
// the (slow) generation/verification CLI calls so a batch isn't bottlenecked on
// one-at-a-time execution, while still capping how many CLIs run concurrently
// (the subscription CLIs rate-limit and each spawns a process).
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  async function worker() {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

/**
 * Creates a gate that allows at most `max` calls to run concurrently; further
 * calls queue (FIFO) until a slot frees. Used to cap in-flight CLI calls
 * PER PROVIDER (e.g. 6 Claude + 3 Codex), independent of how the batch schedules
 * work, since the subscription CLIs have different throughput/rate ceilings.
 */
export function createLimiter(max: number): <T>(fn: () => Promise<T>) => Promise<T> {
  const limit = Math.max(1, Math.floor(max) || 1);
  let active = 0;
  const waiters: Array<() => void> = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= limit) await new Promise<void>((resolve) => waiters.push(resolve));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiters.shift()?.();
    }
  };
}
