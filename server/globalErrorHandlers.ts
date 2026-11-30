/**
 * Global process-level error handlers.
 * Installs once at startup; prevents crashes from unhandled rejections
 * and uncaught exceptions (e.g. swallowed Zod errors re-thrown in console
 * instrumentation paths).
 */
export function installGlobalErrorHandlers(
  logger: { error: (msg: string) => void } = { error: (msg) => console.error(msg) }
): void {
  process.on('unhandledRejection', (reason: unknown) => {
    const msg = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
    logger.error(`[unhandledRejection] ${msg}`);
    // Do NOT exit — log and continue. Crashing on every swallowed rejection
    // is worse than leaking a zombie promise in a long-running server.
  });

  process.on('uncaughtException', (err: Error) => {
    const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
    logger.error(`[uncaughtException] ${msg}`);
    // uncaughtException usually means the process is in an undefined state;
    // a graceful exit is safer than continuing blindly.
    process.exit(1);
  });
}
