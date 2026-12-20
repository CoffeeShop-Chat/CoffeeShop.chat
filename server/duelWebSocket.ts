import type { WebSocket } from "ws";
import { revealNextQuestion, submitAnswer } from "./duelEngine";
import { contactPaused } from "./safetyReview";
import { storage } from "./storage";

/**
 * True iff `userId` is one of the duel's two participants. The WS duel handlers
 * must enforce this themselves: unlike the REST routes (which guard in
 * duelRoutes.ts), these messages would otherwise let any authenticated user
 * reveal another duel's questions and write answer rows into it.
 */
async function isParticipant(duelId: string, userId: string): Promise<boolean> {
  const duel = await storage.getDuel(duelId);
  return !!duel && (duel.challengerId === userId || duel.opponentId === userId);
}

/**
 * Handle a duel WebSocket message for an authenticated user. Returns true if the
 * message was a duel message (so the main handler can stop processing). `send`
 * pushes to a specific user via the shared connection map.
 */
export async function handleDuelWsMessage(
  userId: string,
  username: string,
  message: any,
  ws: WebSocket,
  send: (userId: string, payload: unknown) => boolean,
): Promise<boolean> {
  switch (message.type) {
    case "duelGetQuestion": {
      if (!(await isParticipant(message.duelId, userId))) {
        ws.send(JSON.stringify({ type: "error", message: "Not your duel" }));
        return true;
      }
      const q = await revealNextQuestion(message.duelId, userId);
      ws.send(JSON.stringify({ type: "duelQuestion", duelId: message.duelId, question: q }));
      return true;
    }
    case "duelAnswer": {
      if (!(await isParticipant(message.duelId, userId))) {
        ws.send(JSON.stringify({ type: "error", message: "Not your duel" }));
        return true;
      }
      const result = await submitAnswer(message.duelId, userId, message.questionId, message.selectedAnswer ?? "");
      ws.send(JSON.stringify({ type: "duelAnswerResult", duelId: message.duelId, ...result }));
      const duel = await storage.getDuel(message.duelId);
      if (result.accepted && !result.duplicate && duel?.opponentId) {
        const other = duel.challengerId === userId ? duel.opponentId : duel.challengerId;
        if (!(await contactPaused(other))) send(other, { type: "duelOpponentProgress", duelId: duel.id, from: username });
      }
      if (result.accepted && !result.duplicate && result.runComplete) {
        const fresh = await storage.getDuel(message.duelId);
        if (fresh?.status === "completed") {
          for (const uid of [fresh.challengerId, fresh.opponentId]) {
            if (uid && !(await contactPaused(uid))) send(uid, { type: "duelComplete", duelId: fresh.id, winnerId: fresh.winnerId });
          }
        }
      }
      return true;
    }
    default:
      return false;
  }
}
