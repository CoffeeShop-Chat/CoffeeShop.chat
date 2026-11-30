import { storage } from './storage';
import { isDuplicate } from './triviaDeduplication';

interface OpenTDBQuestion {
  category: string;
  type: string;
  difficulty: string;
  question: string;
  correct_answer: string;
  incorrect_answers: string[];
}

interface OpenTDBResponse {
  response_code: number;
  results: OpenTDBQuestion[];
}

/**
 * Map OpenTDB categories to our interest categories
 */
const categoryMapping: Record<string, string> = {
  // Technology
  'Science: Computers': 'Technology',
  'Science: Gadgets': 'Technology',
  'Science: Mathematics': 'Technology',
  'Vehicles': 'Technology',

  // Sports
  'Sports': 'Sports',

  // Science (NEW CATEGORY)
  'Science & Nature': 'Science',     // FIX: was 'Travel'
  'Animals': 'Science',              // FIX: was 'Travel'

  // Philosophy
  'Mythology': 'Philosophy',
  'General Knowledge': 'Philosophy',
  'History': 'Philosophy',           // Academic/knowledge context

  // Politics (NEW CATEGORY)
  'Politics': 'Politics',            // FIX: was 'Philosophy'

  // Gaming
  'Entertainment: Board Games': 'Gaming',
  'Entertainment: Video Games': 'Gaming',

  // Music
  'Entertainment: Music': 'Music',
  'Entertainment: Musicals & Theatres': 'Music',

  // Art (visual arts, comics, western animation)
  'Art': 'Art',
  'Entertainment: Comics': 'Art',
  'Entertainment: Cartoon & Animations': 'Art',
  'Celebrities': 'Art',

  // Literature (RENAMED from "Books")
  'Entertainment: Books': 'Literature',  // FIX: was 'Books'

  // Movies (NEW CATEGORY)
  'Entertainment: Film': 'Movies',       // FIX: was 'Art'
  'Entertainment: Television': 'Movies', // FIX: was 'Art'

  // Anime (NEW CATEGORY)
  'Entertainment: Japanese Anime & Manga': 'Anime',  // FIX: was 'Art'

  // Travel
  'Geography': 'Travel',

  // Food - NO OpenTDB category available (use The Trivia API)
  // Fitness - NO OpenTDB category available (rely on seed data)
  // Photography - NO OpenTDB category available (rely on seed data)
};

/**
 * OpenTDB category IDs for maximum import mode
 */
const OPENTDB_CATEGORIES = [
  { id: 9, name: 'General Knowledge', interest: 'Philosophy' },
  { id: 10, name: 'Books', interest: 'Literature' },
  { id: 11, name: 'Film', interest: 'Movies' },
  { id: 12, name: 'Music', interest: 'Music' },
  { id: 13, name: 'Musicals & Theatres', interest: 'Music' },
  { id: 14, name: 'Television', interest: 'Movies' },
  { id: 15, name: 'Video Games', interest: 'Gaming' },
  { id: 16, name: 'Board Games', interest: 'Gaming' },
  { id: 17, name: 'Science & Nature', interest: 'Science' },
  { id: 18, name: 'Computers', interest: 'Technology' },
  { id: 19, name: 'Mathematics', interest: 'Technology' },
  { id: 20, name: 'Mythology', interest: 'Philosophy' },
  { id: 21, name: 'Sports', interest: 'Sports' },
  { id: 22, name: 'Geography', interest: 'Travel' },
  { id: 23, name: 'History', interest: 'Philosophy' },
  { id: 24, name: 'Politics', interest: 'Politics' },
  { id: 25, name: 'Art', interest: 'Art' },
  { id: 26, name: 'Celebrities', interest: 'Art' },
  { id: 27, name: 'Animals', interest: 'Science' },
  { id: 28, name: 'Vehicles', interest: 'Technology' },
  { id: 29, name: 'Comics', interest: 'Art' },
  { id: 31, name: 'Japanese Anime & Manga', interest: 'Anime' },
  { id: 32, name: 'Cartoon & Animations', interest: 'Art' },
];

/**
 * Decode HTML entities in text
 */
function decodeHTML(text: string): string {
  const entities: Record<string, string> = {
    '&quot;': '"',
    '&#039;': "'",
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&nbsp;': ' ',
    '&apos;': "'",
    '&ldquo;': '"',
    '&rdquo;': '"',
    '&lsquo;': '\u2018',
    '&rsquo;': '\u2019',
    '&ndash;': '\u2013',
    '&mdash;': '\u2014',
    '&hellip;': '\u2026',
  };

  let decoded = text;
  for (const [entity, char] of Object.entries(entities)) {
    decoded = decoded.replace(new RegExp(entity, 'g'), char);
  }

  return decoded;
}

/**
 * Delay helper function
 */
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Fetch questions from Open Trivia Database API
 */
async function fetchQuestionsFromAPI(
  amount: number = 50,
  category?: number,
  difficulty?: string
): Promise<OpenTDBQuestion[]> {
  let url = `https://opentdb.com/api.php?amount=${amount}`;

  if (category) {
    url += `&category=${category}`;
  }

  if (difficulty) {
    url += `&difficulty=${difficulty}`;
  }

  // Add type=multiple to only get multiple choice questions (not true/false)
  url += '&type=multiple';

  try {
    const response = await fetch(url);
    const data: OpenTDBResponse = await response.json();

    if (data.response_code !== 0) {
      throw new Error(`API returned error code: ${data.response_code}`);
    }

    return data.results;
  } catch (error) {
    console.error('Error fetching from OpenTDB:', error);
    throw error;
  }
}

/**
 * Convert OpenTDB question to our format and insert into database
 */
async function processAndInsertQuestion(question: OpenTDBQuestion, checkDuplicates: boolean = false): Promise<boolean> {
  // Decode the category name (it might have HTML entities)
  const decodedCategory = decodeHTML(question.category);

  // Map the category to our interest
  const interest = categoryMapping[decodedCategory];

  if (!interest) {
    console.log(`Skipping question - unmapped category: ${question.category}`);
    return false;
  }

  // Skip true/false questions (we already filter by API, but just in case)
  if (question.type === 'boolean') {
    return false;
  }

  // Ensure we have exactly 3 incorrect answers
  if (question.incorrect_answers.length !== 3) {
    console.log(`Skipping question - wrong number of incorrect answers: ${question.incorrect_answers.length}`);
    return false;
  }

  const questionText = decodeHTML(question.question);

  // Check for duplicates if requested
  if (checkDuplicates && await isDuplicate(questionText)) {
    return false;
  }

  try {
    await storage.createTriviaQuestion({
      interest,
      difficulty: question.difficulty, // OpenTDB uses 'easy', 'medium', 'hard' - same as ours!
      question: questionText,
      correctAnswer: decodeHTML(question.correct_answer),
      wrongAnswers: question.incorrect_answers.map(decodeHTML),
      isActive: true,
      source: 'opentdb',
    } as any);

    return true;
  } catch (error) {
    console.error(`Error inserting question: "${question.question}"`, error);
    return false;
  }
}

/**
 * Populate a specific category to maximum available questions
 */
async function populateCategoryToMax(
  categoryId: number,
  categoryName: string,
  targetInterest: string
): Promise<number> {
  console.log(`\n=== Importing ${categoryName} (ID: ${categoryId}) → ${targetInterest} ===`);

  let totalImported = 0;
  let totalSkipped = 0;
  let emptyResponseCount = 0;
  const maxEmptyResponses = 3;
  const questionsPerBatch = 50;

  while (emptyResponseCount < maxEmptyResponses) {
    try {
      const url = `https://opentdb.com/api.php?amount=${questionsPerBatch}&category=${categoryId}&type=multiple`;
      const response = await fetch(url);
      const data: OpenTDBResponse = await response.json();

      if (data.response_code !== 0 || data.results.length === 0) {
        emptyResponseCount++;
        console.log(`  Empty/error response (${emptyResponseCount}/${maxEmptyResponses})`);

        if (emptyResponseCount >= maxEmptyResponses) {
          console.log(`  ✓ Category exhausted or unavailable`);
          break;
        }

        await delay(5000);
        continue;
      }

      emptyResponseCount = 0; // Reset on successful response

      console.log(`  Fetched ${data.results.length} questions, processing...`);

      for (const q of data.results) {
        const questionText = decodeHTML(q.question);

        // Check for duplicates
        if (await isDuplicate(questionText)) {
          totalSkipped++;
          continue;
        }

        // Ensure exactly 3 wrong answers
        if (q.incorrect_answers.length !== 3) {
          totalSkipped++;
          continue;
        }

        await storage.createTriviaQuestion({
          interest: targetInterest,
          difficulty: q.difficulty,
          question: questionText,
          correctAnswer: decodeHTML(q.correct_answer),
          wrongAnswers: q.incorrect_answers.map(decodeHTML),
          isActive: true,
          source: 'opentdb',
        } as any);

        totalImported++;
      }

      console.log(`  Progress: ${totalImported} imported, ${totalSkipped} skipped`);
      await delay(5000); // Respect rate limits

    } catch (error) {
      console.error(`  Error in batch:`, error);
      emptyResponseCount++;
      await delay(5000);
    }
  }

  console.log(`✓ ${categoryName}: ${totalImported} questions imported (${totalSkipped} skipped)`);
  return totalImported;
}

/**
 * Maximum import mode - import all available questions from OpenTDB
 */
export async function populateMaximumFromOpenTDB(): Promise<void> {
  console.log('╔═══════════════════════════════════════════════════════════╗');
  console.log('║     OPENTDB MAXIMUM IMPORT - ALL CATEGORIES               ║');
  console.log('╚═══════════════════════════════════════════════════════════╝\n');

  let grandTotal = 0;

  for (const cat of OPENTDB_CATEGORIES) {
    const count = await populateCategoryToMax(cat.id, cat.name, cat.interest);
    grandTotal += count;
  }

  console.log('\n╔═══════════════════════════════════════════════════════════╗');
  console.log(`║  IMPORT COMPLETE: ${String(grandTotal).padStart(4)} total questions imported    ║`);
  console.log('╚═══════════════════════════════════════════════════════════╝\n');

  process.exit(0);
}

/**
 * Main function to populate database with questions from OpenTDB (legacy mode)
 */
export async function populateFromOpenTDB(targetCount: number = 3000): Promise<void> {
  console.log(`Starting to fetch questions from OpenTDB. Target: ${targetCount} total questions`);

  let totalInserted = 0;
  let totalFetched = 0;
  let batchNumber = 0;

  // OpenTDB rate limit: max 50 questions per request, 5 second delay between requests
  const questionsPerBatch = 50;
  const delayBetweenRequests = 5000; // 5 seconds

  // Calculate how many we need (accounting for existing questions)
  const existingCount = 220; // Current seed count
  const questionsNeeded = targetCount - existingCount;

  console.log(`Need to fetch approximately ${questionsNeeded} questions`);
  console.log('Note: Some questions may be skipped due to category mapping or format issues\n');

  while (totalInserted < questionsNeeded) {
    batchNumber++;
    console.log(`\n--- Batch ${batchNumber} ---`);

    try {
      // Fetch questions (no category filter to get variety)
      const questions = await fetchQuestionsFromAPI(questionsPerBatch);
      totalFetched += questions.length;

      console.log(`Fetched ${questions.length} questions from API`);

      // Process and insert each question
      let batchInserted = 0;
      for (const question of questions) {
        const inserted = await processAndInsertQuestion(question, false);
        if (inserted) {
          batchInserted++;
          totalInserted++;
        }

        // Stop if we've reached our target
        if (totalInserted >= questionsNeeded) {
          break;
        }
      }

      console.log(`Inserted ${batchInserted} questions from this batch`);
      console.log(`Progress: ${totalInserted}/${questionsNeeded} (${Math.round((totalInserted/questionsNeeded)*100)}%)`);

      // Stop if we've reached our target
      if (totalInserted >= questionsNeeded) {
        break;
      }

      // Wait before next request to respect rate limits
      console.log(`Waiting ${delayBetweenRequests/1000} seconds before next batch...`);
      await new Promise(resolve => setTimeout(resolve, delayBetweenRequests));

    } catch (error) {
      console.error('Error in batch:', error);
      // Continue to next batch despite errors
    }
  }

  console.log('\n=== Summary ===');
  console.log(`Total questions fetched from API: ${totalFetched}`);
  console.log(`Total questions inserted: ${totalInserted}`);
  console.log(`Success rate: ${Math.round((totalInserted/totalFetched)*100)}%`);
  console.log(`\nYour database should now have approximately ${existingCount + totalInserted} questions!`);
}

// Run when executed directly (but NOT when bundled by esbuild)
const isMainModule = !process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`;
const isBundled = !import.meta.url.includes('/server/');

if (isMainModule && !isBundled) {
  // Check for --max flag
  if (process.argv.includes('--max')) {
    console.log('Running in MAXIMUM IMPORT mode...\n');
    populateMaximumFromOpenTDB();
  } else {
    // Legacy mode with target count
    const targetCount = process.argv[2] ? parseInt(process.argv[2]) : 3000;

    if (isNaN(targetCount) || targetCount < 1) {
      console.error('Invalid target count. Please provide a positive number.');
      process.exit(1);
    }

    console.log(`Target: ${targetCount} total questions in database`);

    populateFromOpenTDB(targetCount)
      .then(() => {
        console.log('\nPopulation complete!');
        process.exit(0);
      })
      .catch((error) => {
        console.error('Population failed:', error);
        process.exit(1);
      });
  }
}
