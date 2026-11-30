import { storage } from './storage';
import { INTERESTS } from '@shared/schema';
import { generateAvatarFromUser } from '@shared/avatarUtils';
import { seedSupportFaqsIfEmpty } from './seedSupportFaqs';

const SUPPORTBOT_USERNAME = 'SupportBot';

/**
 * Initialize the SupportBot user if it doesn't exist
 * Should be called on server startup
 */
export async function initializeSupportbot(): Promise<void> {
  try {
    console.log('Initializing SupportBot...');

    // Check if SupportBot already exists
    const existingBot = await storage.getUserByUsername(SUPPORTBOT_USERNAME);

    if (existingBot) {
      console.log(`SupportBot already exists with ID: ${existingBot.id}`);

      // Ensure bot is marked in bot_users table
      const isBotUser = await storage.isBotUser(existingBot.id);
      if (!isBotUser) {
        await storage.createBotUser({
          userId: existingBot.id,
          botType: 'supportbot',
          isActive: true
        });
        console.log('Marked existing user as bot');
      }

      // Seed FAQ entries if none exist (safe to call every startup)
      try {
        await seedSupportFaqsIfEmpty();
      } catch (error) {
        console.error('Error seeding FAQ entries:', error);
      }

      console.log('SupportBot initialization complete!');
      return;
    }

    // Create the bot user
    console.log('Creating SupportBot user...');
    const botUser = await storage.createUser({
      username: SUPPORTBOT_USERNAME,
      bio: 'I help with questions, bug reports, and feature requests! Type "help" to get started.',
      // Bot is everywhere - no location restrictions
      latitude: null,
      longitude: null,
      country: null,
      city: null,
      isRegistered: true,
      ageRange: null,
      gender: null
    });

    console.log(`SupportBot user created with ID: ${botUser.id}`);

    // Mark as bot in bot_users table
    await storage.createBotUser({
      userId: botUser.id,
      botType: 'supportbot',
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

    console.log('SupportBot user initialization complete!');
  } catch (error) {
    console.error('Error initializing SupportBot:', error);
    throw error;
  }

  // Seed FAQ entries if none exist (safe to call every startup)
  try {
    await seedSupportFaqsIfEmpty();
  } catch (error) {
    console.error('Error seeding FAQ entries:', error);
    // Don't throw - bot can still exist even if FAQs fail to seed
  }

  console.log('SupportBot initialization complete!');
}
