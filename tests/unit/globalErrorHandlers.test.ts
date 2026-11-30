import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { installGlobalErrorHandlers } from "../../server/globalErrorHandlers";

describe("installGlobalErrorHandlers", () => {
  let logged: string[] = [];
  const fakeLogger = { error: (msg: string) => { logged.push(msg); } };

  beforeEach(() => { logged = []; });

  afterEach(() => {
    process.removeAllListeners('unhandledRejection');
    process.removeAllListeners('uncaughtException');
  });

  it("logs a string (not the raw error object) on unhandledRejection", () => {
    installGlobalErrorHandlers(fakeLogger);
    const err = new Error("boom");
    process.emit('unhandledRejection', err, Promise.resolve());
    expect(logged).toHaveLength(1);
    expect(typeof logged[0]).toBe('string');
    expect(logged[0]).toContain('boom');
  });

  it("does not throw when called with a string rejection reason", () => {
    installGlobalErrorHandlers(fakeLogger);
    expect(() => {
      process.emit('unhandledRejection', 'string reason', Promise.resolve());
    }).not.toThrow();
    expect(logged[0]).toContain('string reason');
  });
});
