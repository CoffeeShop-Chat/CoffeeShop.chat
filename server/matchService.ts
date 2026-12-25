import { INTEREST_GRAPH, SCORING, getRelationshipWeight } from '@shared/matchConfig';
import type { UserWithInterests } from '@shared/schema';
import { AGE_RANGES } from '@shared/schema';

export interface ScoredMatch {
  userId: string;
  username: string;
  score: number;
  genderPreferenceScore: number;
  agePreferenceScore: number;
  lastActive: Date | null;
  showOnlineStatus?: boolean;
  interests: string[];
  distance?: number | null;
  ageRange?: string;
  gender?: string;
  bio?: string;
  latitude?: number;
  longitude?: number;
}

/**
 * Calculate gender preference score
 * - Male users prefer Female: +100 points
 * - Female users prefer Male: +100 points
 * - Other/Prefer not to say: no preference (0 points)
 * - Same gender or no match: 0 points
 */
export function calculateGenderPreferenceScore(
  userGender: string | null | undefined,
  candidateGender: string | null | undefined
): number {
  // No preference if user gender is not Male or Female
  if (!userGender || userGender === 'Other' || userGender === 'Prefer not to say') {
    return 0;
  }
  
  // No score if candidate gender is unknown
  if (!candidateGender) {
    return 0;
  }
  
  // Male prefers Female, Female prefers Male
  if (userGender === 'Male' && candidateGender === 'Female') {
    return 100;
  }
  if (userGender === 'Female' && candidateGender === 'Male') {
    return 100;
  }
  
  return 0;
}

/**
 * Calculate age preference score based on gender-specific preferences
 * - Same age range: +50 points
 * - Female users: prefer higher age ranges after same (immediate higher > next higher > ...)
 * - Male users: prefer lower age ranges after same (immediate lower > next lower > ...)
 * - No age range or "Prefer not to say": no preference
 * 
 * Examples:
 * - Female 18-25 sees: 18-25 (50), 26-35 (30), 36-45 (20), 46+ (10)
 * - Male 26-35 sees: 26-35 (50), 18-25 (30), 36-45 (8), 46+ (5)
 */
export function calculateAgePreferenceScore(
  userGender: string | null | undefined,
  userAgeRange: string | null | undefined,
  candidateAgeRange: string | null | undefined
): number {
  // No preference if user has no age range or prefers not to say
  if (!userAgeRange || userAgeRange === 'Prefer not to say') {
    return 0;
  }
  
  // No score if candidate age range is unknown
  if (!candidateAgeRange || candidateAgeRange === 'Prefer not to say') {
    return 0;
  }
  
  // Same age range gets highest priority
  if (userAgeRange === candidateAgeRange) {
    return 50;
  }
  
  // Define age range order
  const ageRangeOrder = ['18-25', '26-35', '36-45', '46+'];
  const userIndex = ageRangeOrder.indexOf(userAgeRange);
  const candidateIndex = ageRangeOrder.indexOf(candidateAgeRange);
  
  // If age range not found in our order, return 0
  if (userIndex === -1 || candidateIndex === -1) {
    return 0;
  }
  
  // Female users: prefer higher age ranges after same
  // Immediate higher gets 30, next higher gets 20, furthest higher gets 10
  // Lower ranges get diminishing scores based on distance
  if (userGender === 'Female') {
    if (candidateIndex > userIndex) {
      // Higher age ranges (preferred direction)
      const distance = candidateIndex - userIndex;
      if (distance === 1) return 30; // Immediate higher
      if (distance === 2) return 20; // Second higher
      if (distance === 3) return 10; // Third higher
    } else {
      // Lower age ranges (non-preferred direction)
      const distance = userIndex - candidateIndex;
      if (distance === 1) return 8;  // Immediate lower
      if (distance === 2) return 5;  // Second lower
      if (distance === 3) return 2;  // Third lower
    }
  }
  
  // Male users: prefer lower age ranges after same
  // Immediate lower gets 30, next lower gets 20, furthest lower gets 10
  // Higher ranges get diminishing scores based on distance
  if (userGender === 'Male') {
    if (candidateIndex < userIndex) {
      // Lower age ranges (preferred direction)
      const distance = userIndex - candidateIndex;
      if (distance === 1) return 30; // Immediate lower
      if (distance === 2) return 20; // Second lower
      if (distance === 3) return 10; // Third lower
    } else {
      // Higher age ranges (non-preferred direction)
      const distance = candidateIndex - userIndex;
      if (distance === 1) return 8;  // Immediate higher
      if (distance === 2) return 5;  // Second higher
      if (distance === 3) return 2;  // Third higher
    }
  }
  
  // For Other or Prefer not to say gender, no directional preference after same
  return 0;
}

/**
 * Calculate match score between two users based on their interests
 * - Direct match (same interest): +10 points
 * - Related interest (from graph): +weight points (1-3)
 */
export function calculateMatchScore(
  userInterests: string[],
  candidateInterests: string[]
): number {
  let score = 0;
  
  // Convert to Sets for O(1) lookup
  const userInterestSet = new Set(userInterests);
  const candidateInterestSet = new Set(candidateInterests);
  
  // Calculate score based on user's interests
  for (const userInterest of userInterests) {
    // Check for direct matches
    if (candidateInterestSet.has(userInterest)) {
      score += SCORING.DIRECT_MATCH;
    }
    
    // Check for related interests
    for (const candidateInterest of candidateInterests) {
      if (userInterest !== candidateInterest) {
        const weight = getRelationshipWeight(userInterest, candidateInterest);
        if (weight > 0) {
          score += weight;
        }
      }
    }
  }
  
  return score;
}

/**
 * Calculate the percentage of shared interests between two users, bounded 0-100.
 *
 * Both the intersection and the union are computed over de-duplicated Sets, so a
 * repeated entry on either side (e.g. stale duplicate rows from the user_interests
 * join, or a client resubmit) can never inflate the numerator past the denominator.
 * Mirrors client/src/lib/interestMatcher.ts#calculateInterestMatch — keep both in
 * sync if the formula ever changes.
 */
export function calculateInterestMatchPercentage(
  interests1: string[],
  interests2: string[]
): number {
  return interestMatchFor(new Set(interests2), interests1);
}

// Discovery reuses the viewer set for every candidate on the page. Compute
// the union size from the two distinct counts without allocating a third set.
export function interestMatchFor(viewer: ReadonlySet<string>, interests: string[]): number {
  const candidate = new Set(interests);
  let shared = 0;
  for (const interest of candidate) {
    if (viewer.has(interest)) shared++;
  }
  const distinct = viewer.size + candidate.size - shared;
  return distinct ? Math.round((shared / distinct) * 100) : 0;
}

/**
 * Score and rank a list of candidate users
 * Returns top N matches sorted by:
 * 1. Interest match score (DESC)
 * 2. Gender preference score (DESC)
 * 3. Age preference score (DESC)
 * 4. Last active time (DESC)
 */
export function scoreAndRankMatches(
  userInterests: string[],
  userGender: string | null | undefined,
  userAgeRange: string | null | undefined,
  candidates: UserWithInterests[],
  limit: number = 50
): ScoredMatch[] {
  // Calculate scores for all candidates
  const scoredMatches: ScoredMatch[] = candidates.map(candidate => ({
    userId: candidate.id,
    username: candidate.username,
    score: calculateMatchScore(userInterests, candidate.interests || []),
    genderPreferenceScore: calculateGenderPreferenceScore(userGender, candidate.gender),
    agePreferenceScore: calculateAgePreferenceScore(userGender, userAgeRange, candidate.ageRange),
    lastActive: candidate.lastActive,
    showOnlineStatus: candidate.showOnlineStatus,
    interests: candidate.interests || [],
    distance: candidate.distance,
    ageRange: candidate.ageRange || undefined,
    gender: candidate.gender || undefined,
    bio: candidate.bio || undefined,
    latitude: candidate.latitude || undefined,
    longitude: candidate.longitude || undefined
  }));
  
  // Sort by multi-tier scoring system
  scoredMatches.sort((a, b) => {
    // First tier: Interest match score (higher is better)
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    
    // Second tier: Gender preference score (higher is better)
    if (b.genderPreferenceScore !== a.genderPreferenceScore) {
      return b.genderPreferenceScore - a.genderPreferenceScore;
    }
    
    // Third tier: Age preference score (higher is better)
    if (b.agePreferenceScore !== a.agePreferenceScore) {
      return b.agePreferenceScore - a.agePreferenceScore;
    }
    
    // Final tier: Last active time (more recent is better)
    if (a.lastActive && b.lastActive) {
      return b.lastActive.getTime() - a.lastActive.getTime();
    }
    
    // Handle null lastActive
    if (a.lastActive && !b.lastActive) return -1;
    if (!a.lastActive && b.lastActive) return 1;
    
    return 0;
  });
  
  // Return top N matches
  return scoredMatches.slice(0, limit);
}
