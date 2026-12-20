import type { Express } from 'express';
import { createHistogram, monitorEventLoopDelay } from 'node:perf_hooks';
import type { Server } from 'node:http';
import { pool } from './db';
import type { Admission } from './admission';

// Per-minute aggregate metrics. Do not collect URLs, query strings, user
// identifiers or bodies. Emit nothing on an idle instance.
export function monitorCapacity(app: Express, server: Server, admission: Admission) {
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
    if (latency.count || busy) {
      console.info('[capacity]', JSON.stringify({
        ...admission.snapshot(), requests: latency.count, failed, limited, busy,
        apiP95ms: latency.count ? latency.percentile(95) : null,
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
