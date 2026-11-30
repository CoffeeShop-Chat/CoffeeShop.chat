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
  createdAt: string | null;
}

export interface DuelDetail {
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

export const duelApi = {
  create: (body: {category?: string; opponentId?: string; allowBot?: boolean; vsBot?: boolean}) =>
    apiClient.post<{duel: {id: string; isBotOpponent: boolean}}>(
      '/api/duels',
      body,
    ),
  list: () => apiClient.get<{duels: EnrichedDuel[]}>('/api/duels'),
  detail: (id: string) =>
    apiClient.get<{detail: DuelDetail}>(`/api/duels/${id}/detail`),
  next: (id: string) =>
    apiClient.get<{question: DuelQuestion | null}>(`/api/duels/${id}/next`),
  answer: async (id: string, questionId: string, selectedAnswer: string, userId?: string) => {
    const att = userId ? await getAttestationToken(userId, id) : null;
    const extraHeaders = att
      ? { 'x-attestation-token': att.token, 'x-attestation-platform': att.platform }
      : undefined;
    return apiClient.post<{
      accepted: boolean;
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
