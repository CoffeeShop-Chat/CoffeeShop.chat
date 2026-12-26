import { apiClient } from './apiClient';
import { getAttestationToken } from './attestation';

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
  outcome: 'won' | 'lost' | 'draw' | 'pending';
  yourScore: number;
  opponentScore: number;
  opponentUsername: string | null;
  isBotOpponent: boolean;
  winnerId: string | null;
  yourRatingBefore: number | null;
  yourRatingAfter: number | null;
  answers: DuelResultAnswer[];
}

export interface DuelQuestion {
  index: number;
  total: number;
  questionId: string;
  question: string;
  options: string[];
  timerMs: number;
  remainingMs?: number;
  difficulty: string;
  interest: string;
}

export interface MyStats {
  glickoRating: number;
  wins: number;
  losses: number;
  draws: number;
  currentWinStreak: number;
  totalDuels: number;
}

export interface EnrichedDuel {
  id: string;
  status: string;
  isBotOpponent: boolean;
  opponentUsername: string | null;
  yourScore: number;
  opponentScore: number | null;
  uiStatus: 'your-turn' | 'waiting' | 'won' | 'lost' | 'draw' | 'expired';
  meta: string;
  /** True when this user sent the challenge. Absent from an older server. */
  youChallenged?: boolean;
  /** The other side has finished their run. Absent from an older server. */
  opponentPlayed?: boolean;
  createdAt: string | null;
}

export interface DuelDetail {
  playMode?: 'choose' | 'verified' | 'casual';
  id: string;
  status: string;
  isBotOpponent: boolean;
  you: {rating: number; finished: boolean};
  opponent: {
    username: string | null;
    isBot: boolean;
    rating: number;
    finished: boolean;
  } | null;
}

async function proofHeaders(id: string, userId?: string) {
  const att = userId ? await getAttestationToken(userId, id).catch(() => null) : null;
  return att ? {'x-attestation-token': att.token, 'x-attestation-platform': att.platform} : undefined;
}

export const duelApi = {
  create: (body: {category?: string; opponentId?: string; allowBot?: boolean; vsBot?: boolean}) =>
    apiClient.post<{duel: {id: string; isBotOpponent: boolean}}>(
      '/api/duels',
      body,
    ),
  list: () => apiClient.get<{duels: EnrichedDuel[]}>('/api/duels'),
  detail: (id: string) =>
    apiClient.get<{detail: DuelDetail}>(`/api/duels/${id}/detail`),
  next: async (id: string, userId?: string) =>
    apiClient.get<{question: DuelQuestion | null; verified?: boolean}>(`/api/duels/${id}/next`, await proofHeaders(id, userId)),
  answer: async (id: string, questionId: string, selectedAnswer: string, userId?: string) => {
    const extraHeaders = await proofHeaders(id, userId);
    return apiClient.post<{
      accepted: boolean;
      timedOut?: boolean;
      isCorrect: boolean;
      pointsAwarded: number;
      runComplete: boolean;
      correctAnswer: string;
    }>(`/api/duels/${id}/answer`, { questionId, selectedAnswer }, extraHeaders);
  },
  result: (id: string) =>
    apiClient.get<{result: DuelResult}>(`/api/duels/${id}/result`),
  rematch: (id: string) =>
    apiClient.post<{duel: {id: string}}>(`/api/duels/${id}/rematch`),
  stats: () => apiClient.get<{stats: MyStats}>('/api/me/stats'),
};
