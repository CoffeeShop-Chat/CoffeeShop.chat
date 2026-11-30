import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createAuthedUser } from "../helpers/auth";
import { createDuel } from "../../server/duelEngine";
import { initializeDuelBot } from "../../server/initializeDuelBot";
import { DUEL_MAX_OPEN_PER_OPPONENT } from "../../server/duelConfig";

beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

describe("duel challenge spam guard", () => {
  it("caps the number of open challenges from one player to the same opponent", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    // Up to the cap is allowed.
    for (let i = 0; i < DUEL_MAX_OPEN_PER_OPPONENT; i++) {
      await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    }
    // One more open challenge to the same opponent is refused.
    await expect(createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false }))
      .rejects.toThrow(/too many|pending/i);
  });

  it("does not count challenges to a different opponent", async () => {
    const a = await createAuthedUser();
    const b = await createAuthedUser();
    const c = await createAuthedUser();
    for (let i = 0; i < DUEL_MAX_OPEN_PER_OPPONENT; i++) {
      await createDuel({ challengerId: a.id, opponentId: b.id, category: null, isBotOpponent: false });
    }
    // A is maxed out against B, but can still challenge C.
    await expect(createDuel({ challengerId: a.id, opponentId: c.id, category: null, isBotOpponent: false }))
      .resolves.toBeTruthy();
  });

  it("exempts bot (practice) duels from the cap", async () => {
    const a = await createAuthedUser();
    const botId = await initializeDuelBot();
    for (let i = 0; i < DUEL_MAX_OPEN_PER_OPPONENT + 2; i++) {
      await expect(createDuel({ challengerId: a.id, opponentId: botId, category: null, isBotOpponent: true }))
        .resolves.toBeTruthy();
    }
  });
});
