import {apiClient} from './apiClient';
import type {UserWithInterests} from '@shared/schema';

/** Landing-screen payload threaded through Terms to account creation. */
export interface AnonymousSignupData {
  username: string;
  ageRange?: string;
  gender?: string;
  lookingFor?: string;
  interests: string[];
  ageAttested: boolean;
  /** Closed-beta invite code (validated upstream by InviteScreen); omitted when the gate is off. */
  inviteCode?: string;
  /**
   * Proof of being at the venue (set by InviteScreen's location check when the
   * server's joining rule allows nearby). Used by the server for the join check
   * only — never stored, and independent of the profile location below.
   */
  joinLatitude?: number;
  joinLongitude?: number;
  /** Discovery location chosen on the Location step; all absent for "anywhere". */
  latitude?: number;
  longitude?: number;
  country?: string;
  city?: string;
}

/**
 * Create the anonymous account (the only user-creation endpoint; also
 * establishes the session — the response's Set-Cookie is stored by
 * apiClient's cookie manager, so subsequent requests are authenticated).
 * CSRF-exempt (pre-listed in apiClient). The server REQUIRES
 * ageAttested === true and returns 400 otherwise.
 */
async function createAnonymousUser(
  data: AnonymousSignupData,
  /** One-use proof from the server's sign-up check; absent when it has none. */
  turnstileToken?: string,
): Promise<UserWithInterests> {
  const response = await apiClient.post<{user: UserWithInterests}>(
    '/api/users/anonymous',
    {
      username: data.username,
      ageRange: data.ageRange,
      gender: data.gender,
      bio: data.lookingFor,
      interests: data.interests,
      ageAttested: data.ageAttested,
      inviteCode: data.inviteCode,
      joinLatitude: data.joinLatitude,
      joinLongitude: data.joinLongitude,
      latitude: data.latitude,
      longitude: data.longitude,
      country: data.country,
      city: data.city,
      turnstileToken,
    },
  );
  return response.user;
}

export const authApi = {createAnonymousUser};
