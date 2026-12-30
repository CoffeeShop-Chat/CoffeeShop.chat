import { storage } from './storage';
import type { InsertSupportFaqEntry } from '@shared/schema';

/**
 * Seed the database with initial FAQ entries for SupportBot
 */

export const DELETION_FAQ_QUESTION = 'How do I delete my account or download my data?';

/**
 * Every stock answer shipped earlier for that question, word for word, oldest
 * first. When the answer in FAQ_ENTRIES changes, add the text it replaces here:
 * seedSupportFaqs() brings an entry up to date only while it still holds one of
 * these.
 */
export const DELETION_FAQ_ANSWERS_SHIPPED_BEFORE: string[] = [
  // until 2026-12-29 (no word about reported material)
  'Go to Profile → Settings. "Export my data" downloads everything we hold about your account as a JSON file. "Delete my account" permanently deletes your profile, posts, comments, chats, friends, duels and Beans after you confirm — it can\'t be undone, and copies in our rotating backups are gone within 30 days. Want to keep a copy? Export first.',
  // from 2026-12-29 (still said the export holds "everything we hold", which it never did)
  'Go to Profile → Settings. "Export my data" downloads everything we hold about your account as a JSON file. "Delete my account" permanently deletes your profile, posts, comments, chats, friends, duels and Beans after you confirm — it can\'t be undone, and copies in our rotating backups are gone within 30 days. If something of yours was reported, a copy of the reported material is kept for safety review, as the Privacy Policy describes. Want to keep a copy? Export first.',
];

/**
 * The same for other stock answers, by question. These two recommended signing
 * out and clearing cookies until 2026-12-31, which loses an account that has no
 * email for good.
 */
export const FAQ_ANSWERS_SHIPPED_BEFORE: Record<string, string[]> = {
  'The app won\'t load. What should I do?': [
    'Try these troubleshooting steps: 1) Refresh the page (Ctrl+R or Cmd+R). 2) Clear your browser cache and cookies. 3) Try a different browser (we support Chrome, Firefox, Safari, Edge). 4) Check your internet connection. 5) Disable browser extensions that might block scripts. If the problem persists, contact support with your browser and device info.',
  ],
  'I can\'t send messages. Help!': [
    'If message sending isn\'t working: 1) Check that you\'re logged in and your session hasn\'t expired. 2) Refresh the page to reconnect. 3) Make sure your message isn\'t empty and is under the character limit. 4) Check if the recipient has blocked you. 5) Try logging out and back in. If the send button stays greyed out, refresh the page.',
  ],
};

export const FAQ_ENTRIES: InsertSupportFaqEntry[] = [
  // ACCOUNT CATEGORY
  {
    question: DELETION_FAQ_QUESTION,
    answer: 'On the website go to Profile → Settings. In the app open your Profile and tap the gear (if "Export my data" is not there, update the app). "Export my data" gives you a copy of your account as a JSON file: your profile and settings, posts, comments, likes, messages, friends, the people you ignore, duels, Beans, and the reports and support requests you sent. It does not hold what other people did, such as reports about you; for that, write to the address in the Privacy Policy. "Delete my account" permanently deletes your profile, posts, comments, chats, friends, duels and Beans after you confirm — it can\'t be undone, and copies in our rotating backups are gone within 30 days. If something of yours was reported, a copy of the reported material is kept for safety review, as the Privacy Policy describes. Want to keep a copy? Export first.',
    category: 'account',
    keywords: ['delete', 'remove', 'erase', 'close', 'deactivate', 'export', 'download', 'my data', 'gdpr', 'privacy'],
    isActive: true
  },
  {
    question: 'How do I create an account?',
    answer: 'Creating an account is easy! When you first visit, you\'ll create an anonymous account by choosing your username, age range, gender, bio, and interests (select 2-5 interests). Optionally enable location to find nearby people. You can later link an email address in Settings to enable cross-device login using either password or magic link authentication.',
    category: 'account',
    keywords: ['account', 'register', 'sign up', 'create', 'new user', 'join', 'anonymous'],
    isActive: true
  },
  {
    question: 'How do I reset my password?',
    answer: 'To reset your password, click on "Forgot Password" on the login page. Enter your registered email address, and we\'ll send you a password reset link. Click the link in your email and follow the instructions to create a new password. The reset link expires after 1 hour for security.',
    category: 'account',
    keywords: ['password', 'reset', 'forgot', 'login', 'change password', 'locked out'],
    isActive: true
  },
  {
    question: 'How do I update my profile?',
    answer: 'To update your profile, navigate to the Profile tab. You can edit your username, age range, gender, bio (max 20 words), and interests (select up to 5). Your avatar is auto-generated based on your profile. In Settings, you can toggle location (GPS or city-based), enable dark mode, manage notifications, and link an email for cross-device login.',
    category: 'account',
    keywords: ['profile', 'edit', 'settings', 'update', 'change', 'bio', 'interests', 'avatar'],
    isActive: true
  },
  {
    question: 'How do I link my email and enable cross-device login?',
    answer: 'By default, your account is anonymous and works on one device only. To login from multiple devices, go to Settings and link your email address. Choose between password authentication or magic link (passwordless). You\'ll receive a verification email - click the link to verify. Once verified, you can login from any device using your email. You can also use this to recover your account if you lose access.',
    category: 'account',
    keywords: ['email', 'verification', 'cross-device', 'login', 'multiple devices', 'verify', 'magic link', 'password'],
    isActive: true
  },

  {
    question: "Why can’t I change my city?",
    answer: "You can change location 10 times per hour. If you reach the limit, your previous location stays selected. Check the retry time in Profile and confirm the destination above your draft before posting.",
    category: "features",
    keywords: ["city", "change city", "change location", "switch cities", "location limit"],
    isActive: true
  },
  {
    question: "Why can’t I post again?",
    answer: "New accounts can publish 3 posts every 15 minutes. After the new account period the limit is 10 per 15 minutes. Wait for the time shown and try again. Check that your location is confirmed.",
    category: "features",
    keywords: ["post", "posting", "post limit", "posting limit", "posts per", "new account limit"],
    isActive: true
  },
  {
    question: "How do I like a post?",
    answer: "Select the heart beside Reply to like a post. Select it again to remove your like.",
    category: "features",
    keywords: ["like", "likes", "unlike", "heart", "like post"],
    isActive: true
  },
  {
    question: "What if my session expired?",
    answer: "Keep a copy of your draft and refresh the page. Avoid signing out of an anonymous account. If the problem continues, contact support@coffeeshop.chat.",
    category: "technical",
    keywords: ["session", "expired", "session expired", "csrf", "security token"],
    isActive: true
  },
  // FEATURES CATEGORY
  {
    question: 'How does location-based matching work?',
    answer: 'Our app uses your GPS location to find people nearby who share your interests. In Settings, you can choose your city from supported locations worldwide. The app calculates distance between you and other users, showing nearby matches first. You can filter users by distance and shared interests to find the best connections.',
    category: 'features',
    keywords: ['location', 'gps', 'nearby', 'distance', 'matching', 'how it works', 'find people'],
    isActive: true
  },
  {
    question: 'What are interests and how do they work?',
    answer: 'Interests help you connect with like-minded people! Choose from 15 categories: Technology, Sports, Science, Philosophy, Politics, Gaming, Music, Art, Literature, Movies, Travel, Food, Fitness, Photography, and Anime. You must select 2-5 interests during registration and can update them anytime in your Profile. The app uses your interests to match you with compatible users nearby.',
    category: 'features',
    keywords: ['interests', 'matching', 'hobbies', 'categories', 'topics', 'topics'],
    isActive: true
  },
  {
    question: 'What is the posts feed and how do I use it?',
    answer: 'Choose a city to see posts from that city only. GPS mode shows nearby posts within 50 km, including posts in nearby cities. Choose Anywhere for the global feed. You can like, reply to or report a post, and delete your own posts.',
    category: 'features',
    keywords: ['posts', 'feed', 'share', 'community', 'updates', 'social', 'local', 'global'],
    isActive: true
  },
  {
    question: 'How do I play trivia with TriviaBot?',
    answer: 'TriviaBot is your friendly trivia companion! Simply send a message to TriviaBot from your messages list. The bot will send you multiple-choice trivia questions based on your interests. Answer correctly to level up from easy to medium to hard difficulty. Track your score and see how well you know your favorite topics!',
    category: 'features',
    keywords: ['trivia', 'game', 'play', 'triviabot', 'quiz', 'questions', 'bot'],
    isActive: true
  },

  // PRIVACY CATEGORY (2 FAQs)
  {
    question: 'How is my privacy protected?',
    answer: 'We take your privacy seriously! Your exact location is never shared - only approximate distance to other users. You control what information appears on your profile. Your password is securely hashed and encrypted. We don\'t sell your data to third parties. You can delete your account at any time from Settings.',
    category: 'privacy',
    keywords: ['privacy', 'safe', 'security', 'data', 'protection', 'confidential'],
    isActive: true
  },
  {
    question: 'What should I do if someone is underage or a conversation is paused?',
    answer: 'Stop chatting and use Report on their profile or in the chat. Choose “Suspected underage account” or email safety@coffeeshop.chat. Do not contact them elsewhere or request ID. A pause is a safety measure while a moderator reviews the situation. If your own account was paused in error, email safety@coffeeshop.chat.',
    category: 'safety',
    keywords: ['underage', 'minor', 'under 18', 'paused', 'child safety'],
    isActive: true
  },
  {
    question: 'How do ranked trivia duels and Beans work?',
    answer: 'Both players must choose ranked in the official mobile app and pass verification throughout the duel. Otherwise the match is casual with no Beans or rating change. Answer on your own without AI, lookups or outside help. Correct answers earn a small speed bonus. You get the full bonus for the first few seconds.',
    category: 'features',
    keywords: ['ranked', 'trivia', 'duel', 'beans', 'rating', 'casual'],
    isActive: true
  },
  {
    question: 'How do I ignore or report a user?',
    answer: 'If someone is bothering you or violating community guidelines, go to their profile and select "Ignore" or "Report". Ignoring prevents them from messaging you and hides their posts from your feed. You can also report users or posts - reports are sent to our moderation team for review. All reports are confidential and taken seriously.',
    category: 'privacy',
    keywords: ['ignore', 'block', 'report', 'spam', 'harassment', 'abuse', 'moderation'],
    isActive: true
  },

  // TECHNICAL CATEGORY (2 FAQs)
  {
    question: 'The app won\'t load. What should I do?',
    answer: 'In the app: 1) Check your internet connection. 2) Close the app fully and open it again. 3) Install the latest update. In a browser: 1) Refresh the page. 2) Check your internet connection. 3) Turn off extensions that might block scripts. Do not sign out, delete the app or clear your cookies to fix this unless you have linked an email: an account without one cannot be recovered. If the problem persists, write to support@coffeeshop.chat with your device and your browser or app version.',
    category: 'technical',
    keywords: ['loading', 'broken', 'error', 'fix', 'not working', 'crash', 'troubleshooting'],
    isActive: true
  },
  {
    question: 'I can\'t send messages. Help!',
    answer: '1) Check your internet connection. 2) In a browser, refresh the page. In the app, close it fully and open it again. 3) Make sure your message isn\'t empty and is under the character limit. 4) New accounts can start a limited number of new chats a day and cannot send links yet. 5) The other person may not be accepting messages from you. Do not sign out to fix this unless you have linked an email: an account without one cannot be recovered.',
    category: 'technical',
    keywords: ['message', 'send', 'chat', 'not working', 'greyed out', 'disabled', 'button'],
    isActive: true
  },

  // GENERAL CATEGORY (1 FAQ)
  {
    question: 'What are the community guidelines?',
    answer: 'Be respectful and kind to all users. No harassment, hate speech, spam, or explicit content. Use the app to make genuine connections. Don\'t share personal contact info publicly. Report users who violate these guidelines. Violations may result in warnings, temporary suspension, or permanent ban. Let\'s keep our community safe and welcoming for everyone!',
    category: 'general',
    keywords: ['rules', 'guidelines', 'conduct', 'behavior', 'terms', 'policy', 'community'],
    isActive: true
  }
];

/**
 * Add every seed entry whose question isn't in the table yet. Runs on every
 * boot, so a new answer added here reaches an existing database (the old
 * "only if empty" seeder never did). Admins can only edit entries, not delete
 * them, so an entry switched off stays off; rewording a question here adds a
 * new entry rather than changing the old one. A changed ANSWER does not reach
 * an existing database by itself: it needs an upgrade rule: see
 * FAQ_ANSWERS_SHIPPED_BEFORE.
 */
export async function seedSupportFaqs(): Promise<void> {
  try {
    const entries = await storage.getAllFaqEntries();
    const existing = new Set(entries.map(f => f.question));
    // Upgrade a stock answer only where the table still holds the text shipped
    // before. Preserve custom answers and disabled entries.
    const feed = FAQ_ENTRIES.find(f => f.question === 'What is the posts feed and how do I use it?')!;
    const legacy = entries.find(f => f.question === feed.question);
    if (legacy?.isActive && legacy.answer === 'The posts feed lets you share short updates (up to 200 characters) with people nearby. If you have location enabled, your posts appear in the Local feed (50km radius). Without location, they appear in the Global feed. You can delete your own posts and report inappropriate posts. The feed auto-refreshes every 20 seconds to show new posts!') {
      await storage.updateFaqEntry(legacy.id, {answer: feed.answer});
    }
    // The same for the deletion answer, which gained the sentence about reported
    // material on 2026-12-29 and, a day later, an honest list of what the
    // export holds: only an entry that still holds a text shipped before is
    // brought up to date.
    const deletion = FAQ_ENTRIES.find(f => f.question === DELETION_FAQ_QUESTION)!;
    const olderDeletion = entries.find(f => f.question === DELETION_FAQ_QUESTION);
    if (olderDeletion?.isActive && DELETION_FAQ_ANSWERS_SHIPPED_BEFORE.includes(olderDeletion.answer)) {
      await storage.updateFaqEntry(olderDeletion.id, {answer: deletion.answer});
    }
    for (const [question, earlier] of Object.entries(FAQ_ANSWERS_SHIPPED_BEFORE)) {
      const current = FAQ_ENTRIES.find(f => f.question === question)!;
      const stored = entries.find(f => f.question === question);
      if (stored?.isActive && earlier.includes(stored.answer)) {
        await storage.updateFaqEntry(stored.id, {answer: current.answer});
      }
    }
    const missing = FAQ_ENTRIES.filter((f) => !existing.has(f.question));
    for (const faq of missing) {
      await storage.createFaqEntry(faq);
    }
    if (missing.length > 0) {
      console.log(`✓ Added ${missing.length} SupportBot FAQ entr${missing.length === 1 ? 'y' : 'ies'}`);
    }
  } catch (error) {
    console.error('Error seeding FAQ entries:', error);
    throw error;
  }
}

// Run if called directly (but NOT when bundled by esbuild)
// Check both isMainModule AND that we're not in a bundled environment
const isMainModule = !process.env.GEOWHISPER_EMBEDDED && import.meta.url === `file://${process.argv[1]}`;
const isBundled = !import.meta.url.includes('/server/');

if (isMainModule && !isBundled) {
  seedSupportFaqs()
    .then(() => {
      console.log('Seeding complete!');
      process.exit(0);
    })
    .catch((error) => {
      console.error('Seeding failed:', error);
      process.exit(1);
    });
}
