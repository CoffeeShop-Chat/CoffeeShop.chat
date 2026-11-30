import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/testDb";
import { seedTriviaQuestionsIfEmpty } from "../../server/seedTriviaQuestions";
import { createAuthedUser } from "../helpers/auth";
import { createDuel } from "../../server/duelEngine";
import { handleDuelWsMessage } from "../../server/duelWebSocket";
import { storage } from "../../server/storage";

beforeEach(async () => { await resetDb(); await seedTriviaQuestionsIfEmpty(); });

// A minimal fake WebSocket that captures what the handler sends back.
function fakeWs() {
  const sent: any[] = [];
  return { sent, ws: { send: (s: string) => sent.push(JSON.parse(s)) } as any };
}
const noopSend = () => false;

describe("duel WebSocket authorization", () => {
  it("refuses duelGetQuestion from a non-participant (no question, no answer rows)", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    const intruder = await createAuthedUser();
    const duel = await createDuel({ challengerId: challenger.id, opponentId: opponent.id, category: null, isBotOpponent: false });

    const { sent, ws } = fakeWs();
    const handled = await handleDuelWsMessage(intruder.id, intruder.username, { type: "duelGetQuestion", duelId: duel.id }, ws, noopSend);

    expect(handled).toBe(true); // it's a duel message, so the handler owns it
    // The intruder must NOT receive a question…
    const q = sent.find(m => m.type === "duelQuestion")?.question;
    expect(q == null || q === null).toBe(true);
    // …and no reveal row may be written for a non-participant.
    expect(await storage.getDuelAnswers(duel.id, intruder.id)).toHaveLength(0);
  });

  it("refuses duelAnswer from a non-participant (not accepted, no row written)", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    const intruder = await createAuthedUser();
    const duel = await createDuel({ challengerId: challenger.id, opponentId: opponent.id, category: null, isBotOpponent: false });
    const qid = duel.questionIds[0];

    const { sent, ws } = fakeWs();
    await handleDuelWsMessage(intruder.id, intruder.username, { type: "duelAnswer", duelId: duel.id, questionId: qid, selectedAnswer: "whatever" }, ws, noopSend);

    const result = sent.find(m => m.type === "duelAnswerResult");
    expect(result?.accepted).not.toBe(true);
    expect(await storage.getDuelAnswers(duel.id, intruder.id)).toHaveLength(0);
  });

  it("still lets a real participant get a question and answer", async () => {
    const challenger = await createAuthedUser();
    const opponent = await createAuthedUser();
    const duel = await createDuel({ challengerId: challenger.id, opponentId: opponent.id, category: null, isBotOpponent: false });

    const { sent, ws } = fakeWs();
    await handleDuelWsMessage(challenger.id, challenger.username, { type: "duelGetQuestion", duelId: duel.id }, ws, noopSend);
    const q = sent.find(m => m.type === "duelQuestion")?.question;
    expect(q).toBeTruthy();
    expect(q.questionId).toBeTruthy();
  });
});
