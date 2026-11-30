import { storage } from './storage';
import { INTERESTS } from '@shared/schema';
import { generateAvatarFromUser } from '@shared/avatarUtils';
import { seedTriviaQuestionsIfEmpty } from './seedTriviaQuestions';

const TRIVIABOT_USERNAME = 'TriviaBot';

/**
 * Initialize the TriviaBot user if it doesn't exist
 * Should be called on server startup
 */
export async function initializeTriviabot(): Promise<void> {
  try {
    console.log('Initializing TriviaBot...');

    // Check if TriviaBot already exists
    const existingBot = await storage.getUserByUsername(TRIVIABOT_USERNAME);

    if (existingBot) {
      console.log(`TriviaBot already exists with ID: ${existingBot.id}`);

      // Ensure bot is marked in bot_users table
      const isBotUser = await storage.isBotUser(existingBot.id);
      if (!isBotUser) {
        await storage.createBotUser({
          userId: existingBot.id,
          botType: 'triviabot',
          isActive: true
        });
        console.log('Marked existing user as bot');
      }

      // Seed trivia questions if none exist (safe to call every startup)
      try {
        await seedTriviaQuestionsIfEmpty();
      } catch (error) {
        console.error('Error seeding trivia questions:', error);
      }
      
      console.log('TriviaBot initialization complete!');
      return;
    }

    // Create the bot user
    console.log('Creating TriviaBot user...');
    const botUser = await storage.createUser({
      username: TRIVIABOT_USERNAME,
      bio: 'I challenge you to trivia games! Ask me "Do you want to play trivia?"',
      // Bot is everywhere - no location restrictions
      latitude: null,
      longitude: null,
      country: null,
      city: null,
      isRegistered: true,
      ageRange: null,
      gender: null
    });

    console.log(`TriviaBot user created with ID: ${botUser.id}`);

    // Mark as bot in bot_users table
    await storage.createBotUser({
      userId: botUser.id,
      botType: 'triviabot',
      isActive: true
    });

    console.log('Marked as bot user');

    // Set bot interests to ALL interests so it appears for everyone
    await storage.setUserInterests(botUser.id, [...INTERESTS]);
    console.log('Set all interests for bot');

    // Generate avatar for bot (using 'bottts' style since gender is null)
    const avatarUrl = generateAvatarFromUser({
      id: botUser.id,
      gender: null,
      ageRange: null,
      interests: [...INTERESTS]
    });

    await storage.updateUser(botUser.id, { avatarUrl });
    console.log('Generated and set avatar');

    console.log('TriviaBot user initialization complete!');
  } catch (error) {
    console.error('Error initializing TriviaBot:', error);
    throw error;
  }

  // Seed trivia questions if none exist (safe to call every startup)
  try {
    await seedTriviaQuestionsIfEmpty();
  } catch (error) {
    console.error('Error seeding trivia questions:', error);
    // Don't throw - bot can still exist even if questions fail to seed
  }

  // VALIDATE that questions exist after seeding
  try {
    const { total } = await storage.getTriviaQuestions({ page: 1, limit: 1 });
    if (total === 0) {
      console.error('❌ CRITICAL: No trivia questions in database after seeding!');
      console.error('❌ TriviaBot will not function correctly!');
      console.error('❌ Please check database permissions and seeding logs above.');
      // Fail fast rather than running with broken trivia
      throw new Error('Trivia questions missing - bot cannot function');
    } else {
      console.log(`✓ Trivia database healthy: ${total} questions available`);
    }
  } catch (error: any) {
    if (error?.message?.includes('Trivia questions missing')) {
      throw error;
    }
    console.error('Failed to validate trivia questions:', error);
    throw error;
  }

  console.log('TriviaBot initialization complete!');
}
