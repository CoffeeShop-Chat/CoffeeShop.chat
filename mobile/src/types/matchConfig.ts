// Interest relationship graph for match scoring
// Each interest maps to related interests with a weight (1-3)
export const INTEREST_GRAPH: Record<string, Record<string, number>> = {
  "Technology": { "Gaming": 3, "Photography": 2, "Movies": 1, "Science": 3 },
  "Sports": { "Fitness": 3, "Travel": 1 },
  "Philosophy": { "Literature": 2, "Politics": 2, "Music": 1, "Science": 2 },
  "Gaming": { "Technology": 3, "Music": 2, "Anime": 2 },
  "Music": { "Gaming": 2, "Art": 2, "Anime": 1, "Philosophy": 1 },
  "Art": { "Music": 2, "Photography": 2, "Literature": 2 },
  "Literature": { "Philosophy": 2, "Politics": 1, "Art": 2, "Science": 1 },
  "Science": { "Technology": 3, "Philosophy": 2, "Literature": 1 },
  "Travel": { "Food": 2, "Photography": 2, "Sports": 1 },
  "Food": { "Travel": 2, "Fitness": 1 },
  "Fitness": { "Sports": 3, "Food": 1, "Photography": 1 },
  "Politics": { "Philosophy": 2, "Literature": 1 },
  "Movies": { "Technology": 1, "Anime": 2, "Photography": 1 },
  "Photography": { "Art": 2, "Travel": 2, "Technology": 2, "Movies": 1, "Fitness": 1 },
  "Anime": { "Gaming": 2, "Music": 1, "Movies": 2 }
};

// Scoring constants
export const SCORING = {
  DIRECT_MATCH: 10,  // Points for exact interest match
  MIN_WEIGHT: 1,     // Minimum relationship weight
  MAX_WEIGHT: 3      // Maximum relationship weight
} as const;

// Helper to get relationship weight between two interests
export function getRelationshipWeight(interest1: string, interest2: string): number {
  return INTEREST_GRAPH[interest1]?.[interest2] ?? 0;
}

// Helper to check if two interests are related
export function areInterestsRelated(interest1: string, interest2: string): boolean {
  return getRelationshipWeight(interest1, interest2) > 0;
}
