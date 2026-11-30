import { storage } from "./storage";
import { revealNextQuestion, submitAnswer } from "./duelEngine";

const DUELBOT_USERNAME = "DuelBot";

/** Ensure the DuelBot user exists and is registered in bot_users (mirrors TriviaBot). */
export async function initializeDuelBot(): Promise<string> {
  const existing = await storage.getUserByUsername(DUELBOT_USERNAME);
  if (existing) {
    if (!(await storage.isBotUser(existing.id))) {
      await storage.createBotUser({ userId: existing.id, botType: "duelbot", isActive: true } as any);
    }
    await storage.getOrCreateUserGameStats(existing.id);
    return existing.id;
  }
  const bot = await storage.createUser({
    username: DUELBOT_USERNAME,
    bio: "I'm always up for a Trivia Duel!",
    isRegistered: true,
    latitude: null, longitude: null, country: null, city: null, ageRange: null, gender: null,
  } as any);
  await storage.createBotUser({ userId: bot.id, botType: "duelbot", isActive: true } as any);
  await storage.getOrCreateUserGameStats(bot.id);
  return bot.id;
}

export async function getDuelBotId(): Promise<string> {
  const bot = await storage.getUserByUsername(DUELBOT_USERNAME);
  return bot ? bot.id : initializeDuelBot();
}

/**
 * Play the bot's half of a duel, human-paced (a short delay per question, never
 * instant). Accuracy is moderate so the bot is beatable. Bot duels are
 * rating-neutral; finalization skips ratings when isBotOpponent.
 */
export async function playBotTurn(duelId: string, botId: string): Promise<void> {
  while (true) {
    const q = await revealNextQuestion(duelId, botId);
    if (!q) break;
    await new Promise(res => setTimeout(res, 2000 + Math.floor(Math.random() * 4000)));
    const full = await storage.getTriviaQuestion(q.questionId);
    const answerCorrectly = Math.random() < 0.65;
    const answer = answerCorrectly && full ? full.correctAnswer : q.options[Math.floor(Math.random() * q.options.length)];
    await submitAnswer(duelId, botId, q.questionId, answer);
  }
}
