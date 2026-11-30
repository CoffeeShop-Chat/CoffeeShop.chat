import {apiClient} from './apiClient';

export interface MyBadgeCategory {
  interest: string;
  answerCount: number;
  correctCount: number;
  accuracy: number;
  duelsPlayed: number;
  lastQualifyingDuelAt: string;
  state: 'active' | 'dormant' | 'none';
}

export interface MyBadgesResponse {
  thresholds: {minAnswers: number; minAccuracy: number; activeWindowDays: number};
  isRegistered: boolean;
  categories: MyBadgeCategory[];
}

export const badgesApi = {
  /** Own per-category badge progress. */
  mine: () => apiClient.get<MyBadgesResponse>('/api/me/badges'),
};

export default badgesApi;
