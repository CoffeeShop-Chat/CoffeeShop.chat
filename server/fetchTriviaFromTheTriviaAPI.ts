import { storage } from './storage';

interface TheTriviaAPIQuestion {
  question: { text: string };
  correctAnswer: string;
  incorrectAnswers: string[];
  difficulty: "easy" | "medium" | "hard";
  category: string;
}

const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

// The Trivia API category slug → our INTERESTS value.
const CATEGORY_MAP: Record<string, string> = {
  music: 'Music',
  sport_and_leisure: 'Sports',
  film_and_tv: 'Movies',
  arts_and_literature: 'Literature',
  history: 'Philosophy',
  society_and_culture: 'Philosophy',
  science: 'Science',
  geography: 'Travel',
  food_and_drink: 'Food',
  general_knowledge: 'Science',
};

async function fetchCategory(slug: string, interest: string, perCategory: number): Promise<{ imported: number; skipped: number }> {
  let imported = 0, skipped = 0;
  const limit = 50;
  while (imported < perCategory) {
    const url = `https://the-trivia-api.com/v2/questions?categories=${slug}&limit=${limit}`;
    try {
      const res = await fetch(url);
      const data: TheTriviaAPIQuestion[] = await res.json();
      if (!Array.isArray(data) || data.length === 0) break;
      for (const q of data) {
        if (q.incorrectAnswers?.length !== 3) { skipped++; continue; }
        const created = await storage.createTriviaQuestion({
          interest, difficulty: q.difficulty, question: q.question.text,
          correctAnswer: q.correctAnswer, wrongAnswers: q.incorrectAnswers,
          isActive: true, source: 'thetriviaapi',
        } as any);
        if (created) imported++; else skipped++;
        if (imported >= perCategory) break;
      }
      await delay(1000);
    } catch (e) { console.error(`Error fetching ${slug}:`, e); break; }
  }
  return { imported, skipped };
}

export async function fetchAllTheTriviaApi(perCategory: number = 200): Promise<void> {
  let totalImported = 0, totalSkipped = 0;
  for (const [slug, interest] of Object.entries(CATEGORY_MAP)) {
    console.log(`\nFetching ${slug} → ${interest} (up to ${perCategory})...`);
    const { imported, skipped } = await fetchCategory(slug, interest, perCategory);
    console.log(`  ${slug}: +${imported} imported, ${skipped} skipped/dupe`);
    totalImported += imported; totalSkipped += skipped;
  }
  console.log(`\n✅ The Trivia API import complete: ${totalImported} imported, ${totalSkipped} skipped.`);
  process.exit(0);
}

const perCategory = parseInt(process.argv[2]) || 200;
fetchAllTheTriviaApi(perCategory);
