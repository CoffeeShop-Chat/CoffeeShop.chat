import type { Express } from 'express';
import { createHistogram, monitorEventLoopDelay } from 'node:perf_hooks';
import type { Server } from 'node:http';
import { pool } from './db';
import type { Admission, HoldNotifier } from './admission';
import { applySlowMinute, type SlowWatch } from './slowHold';

// Per-minute aggregate metrics. Do not collect URLs, query strings, user
// identifiers or bodies. Emit nothing on an idle instance.
export function monitorCapacity(
  app: Express, server: Server, admission: Admission,
  slow?: { watch: SlowWatch; notify: HoldNotifier },
) {
  const latency = createHistogram();
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  let failed = 0, limited = 0, busy = 0, peakWaiters = 0;
  app.use('/api', (_req, res, next) => {
    const start = performance.now();
    res.once('finish', () => {
      if (res.locals.signupBusy) {
        busy++;
        return;
      }
      latency.record(Math.max(1, Math.round(performance.now() - start)));
      if (res.statusCode >= 500) failed++;
      if (res.statusCode === 429) limited++;
      peakWaiters = Math.max(peakWaiters, pool.waitingCount);
    });
    next();
  });
  const report = setInterval(() => {
    const requests = latency.count;
    const apiP95ms = requests ? latency.percentile(95) : null;
    // Judge the minute before logging, so the line shows the hold it caused.
    // Deliberate signup refusals are in none of these numbers, so a pause
    // cannot keep itself alive.
    if (slow) applySlowMinute(slow.watch, admission, { requests, failed, p95ms: apiP95ms }, slow.notify);
    if (requests || busy) {
      console.info('[capacity]', JSON.stringify({
        ...admission.snapshot(), requests, failed, limited, busy, apiP95ms,
        loopP95ms: Math.round(loop.percentile(95) / 1e6), peakWaiters,
      }));
    }
    failed = limited = busy = peakWaiters = 0;
    latency.reset();
    loop.reset();
  }, 60_000);
  report.unref();
  server.once('close', () => {
    clearInterval(report);
    loop.disable();
  });
}
