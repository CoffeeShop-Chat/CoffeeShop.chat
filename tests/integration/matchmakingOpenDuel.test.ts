/**
 * "Find a duel" must not pair you with someone you already have an open duel
 * with (walkthrough 2026-12-17: it matched MagicPenguin43 a second time).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { createAuthedUser } from "../helpers/auth";
import { storage } from "../../server/storage";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createDuel } from "../../server/duelEngine";

beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

describe("matchmaking candidates", () => {
  it("leaves out people you already have an open duel with, in either direction", async () => {
    const me = await createAuthedUser();
    const iChallenged = await createAuthedUser();
    const challengedMe = await createAuthedUser();
    const free = await createAuthedUser();
    await createDuel({ challengerId: me.id, opponentId: iChallenged.id, category: null, isBotOpponent: false });
    await createDuel({ challengerId: challengedMe.id, opponentId: me.id, category: null, isBotOpponent: false });

    const ids = (await storage.findDuelOpponentCandidates(me.id, 0, 10_000, 20)).map(r => r.userId);
    expect(ids).toContain(free.id);
    expect(ids).not.toContain(iChallenged.id);
    expect(ids).not.toContain(challengedMe.id);
  });

  it("offers them again once the duel is over", async () => {
    const me = await createAuthedUser();
    const other = await createAuthedUser();
    const duel = await createDuel({ challengerId: me.id, opponentId: other.id, category: null, isBotOpponent: false });
    await storage.updateDuel(duel.id, { status: "completed" });
    const ids = (await storage.findDuelOpponentCandidates(me.id, 0, 10_000, 20)).map(r => r.userId);
    expect(ids).toContain(other.id);
  });
});
