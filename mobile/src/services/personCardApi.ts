import {apiClient} from './apiClient';
import type {UserWithInterests} from '@/types/schema';

/**
 * What the chat window shows about the other person: the facts of the Discover
 * card, for this viewer (GET /api/users/:id/card). `distanceBand` is null when
 * there is nothing to measure or the person is outside the discovery radius;
 * `lastActive` is null when they hide their online status.
 */
export interface PersonCard extends Omit<UserWithInterests, 'distance' | 'matchPercentage'> {
  interests: string[];
  sharedInterests: string[];
  matchPercentage: number;
  distance: number | null;
  primaryBadge?: string | null;
  badgeCount?: number;
}

export const personCardApi = {
  get: (userId: string): Promise<PersonCard> => apiClient.get(`/api/users/${userId}/card`),
};
