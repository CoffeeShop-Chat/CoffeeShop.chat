import { apiRequest } from "./queryClient";

export interface DuelQuestion {
  index: number; total: number; questionId: string;
  question: string; options: string[]; timerMs: number; remainingMs?: number;
  difficulty: string; interest: string;
}
export interface MyStats {
  glickoRating: number; wins: number; losses: number; draws: number;
  currentWinStreak: number; totalDuels: number;
}
export interface DuelResultAnswer {
  questionId: string;
  question: string;
  correctAnswer: string;
  yourAnswer: string | null;
  yourCorrect: boolean;
  yourPoints: number;
  opponentCorrect: boolean;
  opponentPoints: number;
}
export interface DuelResult {
  ready: boolean;
  status: string;
  outcome: "won" | "lost" | "draw" | "pending";
  yourScore: number;
  opponentScore: number;
  opponentUsername: string | null;
  opponentId: string | null;
  isBotOpponent: boolean;
  winnerId: string | null;
  yourRatingBefore: number | null;
  yourRatingAfter: number | null;
  answers: DuelResultAnswer[];
}

export interface EnrichedDuel {
  id: string;
  status: string;
  isBotOpponent: boolean;
  opponentUsername: string | null;
  yourScore: number;
  opponentScore: number | null;
  uiStatus: "your-turn" | "waiting" | "won" | "lost" | "draw" | "expired";
  meta: string;
  /** True when this user sent the challenge. Absent from an older server. */
  youChallenged?: boolean;
  /** The other side has finished their run. Absent from an older server. */
  opponentPlayed?: boolean;
  createdAt: string | null;
  expiresAt: string | null;
}

export interface DuelDetail {
  id: string;
  status: string;
  isBotOpponent: boolean;
  you: { rating: number; finished: boolean };
  opponent: { username: string | null; isBot: boolean; rating: number; finished: boolean } | null;
}

async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await apiRequest(method, url, body);
  return (await res.json()) as T;
}

export const duelApi = {
  // allowBot only PERMITS the DuelBot when no person is found; vsBot forces it
  // (practice: no matchmaking, no rating change).
  create: (body: { category?: string; opponentId?: string; allowBot?: boolean; vsBot?: boolean }) =>
    json<{ duel: { id: string; isBotOpponent: boolean; expiresAt?: string | null }; opponentUsername: string | null }>("POST", "/api/duels", body),
  list: () => json<{ duels: EnrichedDuel[] }>("GET", "/api/duels"),
  detail: (id: string) => json<{ detail: DuelDetail }>("GET", `/api/duels/${id}/detail`),
  next: (id: string) => json<{ question: DuelQuestion | null }>("GET", `/api/duels/${id}/next`),
  answer: (id: string, questionId: string, selectedAnswer: string) =>
    json<{ accepted: boolean; timedOut?: boolean; isCorrect: boolean; pointsAwarded: number; runComplete: boolean; basePoints: number; speedBonus: number; secondsLeft: number; correctAnswer: string }>("POST", `/api/duels/${id}/answer`, { questionId, selectedAnswer }),
  rematch: (id: string) => json<{ duel: { id: string } }>("POST", `/api/duels/${id}/rematch`),
  result: (id: string) => json<{ result: DuelResult }>("GET", `/api/duels/${id}/result`),
  stats: () => json<{ stats: MyStats }>("GET", "/api/me/stats"),
};
