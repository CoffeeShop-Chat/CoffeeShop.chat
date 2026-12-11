/**
 * Which source category an imported trivia question is filed under (one of
 * INTERESTS). A source category that is not listed is not imported at all.
 *
 * Mixed "general knowledge" style categories are deliberately absent: they fit
 * no single interest, and mapping them wholesale filled Philosophy and Science
 * with unrelated questions (found in the production QC of 2026-12-11, when 678
 * of Philosophy's 889 questions turned out to be imports of this kind).
 * Pinned by tests/unit/triviaImportQuality.test.ts.
 */

/** Open Trivia DB category name (HTML-decoded) → interest. */
export const OPENTDB_CATEGORY_MAP: Record<string, string> = {
  // Technology
  'Science: Computers': 'Technology',
  'Science: Gadgets': 'Technology',
  'Vehicles': 'Technology',
  // Science
  'Science & Nature': 'Science',
  'Science: Mathematics': 'Science',
  'Animals': 'Science',
  // Philosophy: myths and legends belong with belief systems.
  'Mythology': 'Philosophy',
  // Politics: history here is the history of states, wars and rulers.
  'History': 'Politics',
  'Politics': 'Politics',
  // Sports
  'Sports': 'Sports',
  // Gaming
  'Entertainment: Board Games': 'Gaming',
  'Entertainment: Video Games': 'Gaming',
  // Music
  'Entertainment: Music': 'Music',
  'Entertainment: Musicals & Theatres': 'Music',
  // Art
  'Art': 'Art',
  'Entertainment: Comics': 'Art',
  'Entertainment: Cartoon & Animations': 'Art',
  // Literature
  'Entertainment: Books': 'Literature',
  // Movies
  'Entertainment: Film': 'Movies',
  'Entertainment: Television': 'Movies',
  // Anime
  'Entertainment: Japanese Anime & Manga': 'Anime',
  // Travel
  'Geography': 'Travel',
  // Not imported: 'General Knowledge' and 'Celebrities' (no single interest).
  // No OpenTDB category exists for Food, Fitness or Photography.
};

/** Open Trivia DB category ids, for the import-everything mode. */
export const OPENTDB_CATEGORIES: ReadonlyArray<{ id: number; name: string; interest: string }> = [
  { id: 10, name: 'Books', interest: 'Literature' },
  { id: 11, name: 'Film', interest: 'Movies' },
  { id: 12, name: 'Music', interest: 'Music' },
  { id: 13, name: 'Musicals & Theatres', interest: 'Music' },
  { id: 14, name: 'Television', interest: 'Movies' },
  { id: 15, name: 'Video Games', interest: 'Gaming' },
  { id: 16, name: 'Board Games', interest: 'Gaming' },
  { id: 17, name: 'Science & Nature', interest: 'Science' },
  { id: 18, name: 'Computers', interest: 'Technology' },
  { id: 19, name: 'Mathematics', interest: 'Science' },
  { id: 20, name: 'Mythology', interest: 'Philosophy' },
  { id: 21, name: 'Sports', interest: 'Sports' },
  { id: 22, name: 'Geography', interest: 'Travel' },
  { id: 23, name: 'History', interest: 'Politics' },
  { id: 24, name: 'Politics', interest: 'Politics' },
  { id: 25, name: 'Art', interest: 'Art' },
  { id: 27, name: 'Animals', interest: 'Science' },
  { id: 28, name: 'Vehicles', interest: 'Technology' },
  { id: 29, name: 'Comics', interest: 'Art' },
  { id: 31, name: 'Japanese Anime & Manga', interest: 'Anime' },
  { id: 32, name: 'Cartoon & Animations', interest: 'Art' },
];

/** The Trivia API category slug → interest. */
export const THE_TRIVIA_API_CATEGORY_MAP: Record<string, string> = {
  music: 'Music',
  sport_and_leisure: 'Sports',
  film_and_tv: 'Movies',
  arts_and_literature: 'Literature',
  history: 'Politics',
  science: 'Science',
  geography: 'Travel',
  food_and_drink: 'Food',
  // Not imported: general_knowledge and society_and_culture (no single interest).
};
