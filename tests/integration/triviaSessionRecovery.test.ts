import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { createAuthedUser } from "../helpers/auth";
import { resetDb } from "../helpers/testDb";

// Regression coverage for the late-answer fix: when a trivia round is
// auto-completed after 24h of inactivity, `getActiveGameSession` returns
// nothing, so the bot needs `getMostRecentGameSession` to tell a stale answer
// apart from idle chatter and explain why it wasn't scored.
describe("getMostRecentGameSession", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("returns undefined when the user has never played", async () => {
    const user = await createAuthedUser();
    expect(await storage.getMostRecentGameSession(user.id)).toBeUndefined();
  });

  it("returns the most recent session regardless of status", async () => {
    const user = await createAuthedUser();

    const older = await storage.createGameSession(user.id);
    await storage.updateGameSession(older.id, {
      startedAt: new Date(Date.now() - 60_000),
      status: "completed",
      completedAt: new Date(Date.now() - 30_000),
    });

    const newer = await storage.createGameSession(user.id);
    // Simulate the idle sweep expiring the newer session.
    await storage.updateGameSession(newer.id, {
      startedAt: new Date(),
      status: "expired",
      completedAt: new Date(),
    });

    // getActiveGameSession finds nothing (older user-ended, newer swept), but
    // the recovery lookup still surfaces the newest row.
    expect(await storage.getActiveGameSession(user.id)).toBeUndefined();

    const got = await storage.getMostRecentGameSession(user.id);
    expect(got?.id).toBe(newer.id);
    expect(got?.status).toBe("expired");
  });

  it("is scoped per user", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const sessionA = await storage.createGameSession(a.id);

    expect((await storage.getMostRecentGameSession(a.id))?.id).toBe(sessionA.id);
    expect(await storage.getMostRecentGameSession(b.id)).toBeUndefined();
  });
});
