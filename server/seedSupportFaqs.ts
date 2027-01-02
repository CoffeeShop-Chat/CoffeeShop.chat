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
 * The same for other stock answers, by question. The first two recommended
 * signing out and clearing cookies until 2026-12-31, which loses an account
 * that has no email for good. The other five were corrected against the code
 * when the answer set grew to 43: no word about invitations or the 18+
 * confirmation, a distance filter that does not exist, no word about the
 * length of a post, and a ranked mode that is not switched on.
 */
export const FAQ_ANSWERS_SHIPPED_BEFORE: Record<string, string[]> = {
  'The app won\'t load. What should I do?': [
    'Try these troubleshooting steps: 1) Refresh the page (Ctrl+R or Cmd+R). 2) Clear your browser cache and cookies. 3) Try a different browser (we support Chrome, Firefox, Safari, Edge). 4) Check your internet connection. 5) Disable browser extensions that might block scripts. If the problem persists, contact support with your browser and device info.',
  ],
  'I can\'t send messages. Help!': [
    'If message sending isn\'t working: 1) Check that you\'re logged in and your session hasn\'t expired. 2) Refresh the page to reconnect. 3) Make sure your message isn\'t empty and is under the character limit. 4) Check if the recipient has blocked you. 5) Try logging out and back in. If the send button stays greyed out, refresh the page.',
    // until 2027-01-01 (links: only the first-day rule)
    '1) Check your internet connection. 2) In a browser, refresh the page. In the app, close it fully and open it again. 3) Make sure your message isn\'t empty and is under the character limit. 4) New accounts can start a limited number of new chats a day and cannot send links yet. 5) The other person may not be accepting messages from you. Do not sign out to fix this unless you have linked an email: an account without one cannot be recovered.',
  ],
  // until the answer set grew to 43 (written 2026-12-31)
  "How do I create an account?": [
    'Creating an account is easy! When you first visit, you\'ll create an anonymous account by choosing your username, age range, gender, bio, and interests (select 2-5 interests). Optionally enable location to find nearby people. You can later link an email address in Settings to enable cross-device login using either password or magic link authentication.',
  ],
  // until the answer set grew to 43 (written 2026-12-31)
  "Why can’t I post again?": [
    "New accounts can publish 3 posts every 15 minutes. After the new account period the limit is 10 per 15 minutes. Wait for the time shown and try again. Check that your location is confirmed.",
  ],
  // until the answer set grew to 43 (written 2026-12-31)
  "How does location-based matching work?": [
    'Our app uses your GPS location to find people nearby who share your interests. In Settings, you can choose your city from supported locations worldwide. The app calculates distance between you and other users, showing nearby matches first. You can filter users by distance and shared interests to find the best connections.',
  ],
  // until the answer set grew to 43 (written 2026-12-31)
  "What is the posts feed and how do I use it?": [
    'Choose a city to see posts from that city only. GPS mode shows nearby posts within 50 km, including posts in nearby cities. Choose Anywhere for the global feed. You can like, reply to or report a post, and delete your own posts.',
  ],
  // until the answer set grew to 43 (written 2026-12-31)
  "How do ranked trivia duels and Beans work?": [
    'Both players must choose ranked in the official mobile app and pass verification throughout the duel. Otherwise the match is casual with no Beans or rating change. Answer on your own without AI, lookups or outside help. Correct answers earn a small speed bonus. You get the full bonus for the first few seconds.',
  ],
  // until a friend could be removed without ignoring them (2027-01-02)
  "How do I add a friend?": [
    "Use “Add friend” on a person. Website: in the menu on their row in the Active tab, or at the top of your chat with them. App: on their card in Discover, or on their profile sheet. They get a request, and you are friends once they accept. Your friends and requests: Profile → Friends on the website, Profile → Settings → Friends in the app. Without a verified email you can have up to 20 friends; with one, up to 500. Being friends does not show them where you are or when you are online. Ignoring someone ends the friendship.",
  ],
  // until links needed a confirmed email and a real chat (2027-01-01)
  "What limits does a new account have?": [
    "For its first 24 hours an account has a few limits. It can start up to 10 new conversations a day; replies, and chats with friends, do not count. It cannot send or post links. It can publish 3 posts every 15 minutes. After the first day: up to 40 new conversations a day, links are allowed, and 10 posts every 15 minutes. Linking an email does not remove these limits.",
  ],
  // until links needed a confirmed email and a real chat (2027-01-01)
  "Can I send photos, links or voice messages?": [
    "Chats and posts are text only: there are no photos, files or voice messages. Emoji work. Links: an account cannot send or post links during its first day. After that, links are allowed in chats, posts, comments and your bio, but sending the same message to many people who have not replied is blocked.",
  ],
  // until 2027-01-02: it sent people to a profile page the website does not have
  'How do I ignore or report a user?': [
    'If someone is bothering you or violating community guidelines, go to their profile and select "Ignore" or "Report". Ignoring prevents them from messaging you and hides their posts from your feed. You can also report users or posts - reports are sent to our moderation team for review. All reports are confidential and taken seriously.',
  ],
  // until 2027-01-02: no word about a mistaken child-safety ban (Terms, Beta 1.4)
  "Why is my account limited or banned, and how do I appeal?": [
    "A moderator can limit an account after a report or a broken rule. A warning limits nothing. A restriction is temporary, normally 72 hours: you cannot post, comment, send friend requests or challenge people to duels, and you can message only people who wrote to you first. “Account under review” is a pause while a moderator looks at a safety concern; no decision has been made yet. A ban ends your access for a set time or for good, and the ban screen says which. To appeal a ban, use the appeal form on that screen (one appeal per ban). For a restriction or removed content, write to appeals@coffeeshop.chat and ask for the reasons. For a pause you think is a mistake, write to safety@coffeeshop.chat. Bans under the child safety policy cannot be appealed. Never send ID documents.",
  ],
};

/**
 * Keywords shipped earlier, by question, for an entry whose answer did not
 * change. Replaced only where the table still holds exactly these.
 */
export const FAQ_KEYWORDS_SHIPPED_BEFORE: Record<string, string[]> = {
  // until "How many posts can I make?" found the answer about the feed (2027-01-02)
  "Why can’t I post again?": ["post", "posting", "post limit", "posting limit", "posts per", "new account limit"],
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
    answer: "On the welcome page choose a username (or keep the one suggested), and if you like your age range, gender and a short line about what you are looking for. Pick 2 to 5 interests. You confirm that you are 18 or older and accept the Terms. If this server asks for an invitation code, you enter it first, or request one on the same screen. Last, you choose GPS, a city or Anywhere. The account needs no email and exists only on that device until you link one (Profile on the website, Profile → Settings in the app). Link an email soon, so you can sign in again on another device.",
    category: 'account',
    keywords: ['account', 'register', 'sign up', 'create', 'new user', 'join', 'anonymous', 'invite code', 'invitation code', 'invitation', 'invite'],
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
    question: "How do I change my city?",
    answer: "You can pick a city without sharing GPS. Website: open Profile, find Location, tap City, choose the country and city, then “Confirm location”. App: Profile → Edit Profile → Location → “Select Country & City”, then the tick at the top. For the worldwide feed choose Anywhere (website) or “No Location (Browse All)” (app). Your older posts stay where you posted them. You can change your location 10 times an hour.",
    category: "features",
    keywords: ["city", "change city", "change my city", "change location", "change my location", "switch city", "pick a city", "choose a city", "another city", "without gps", "without sharing gps", "gps permission", "denied gps", "turn off gps", "global", "back to global", "from global", "to global"],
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
    answer: "New accounts can publish 3 posts every 15 minutes. After the new account period the limit is 10 per 15 minutes. Wait for the time shown and try again. A post can be up to 200 characters, and the website also keeps it to 20 words. Check that your location is confirmed.",
    category: "features",
    keywords: ["post", "posting", "post limit", "posting limit", "posts per", "new account limit", "many posts"],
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
    answer: "The people list (Active on the website, Discover in the app) shows who is near you: within 50 km if you use GPS, or in your city if you chose one. When few people are nearby, it also shows people further away. People who share more of your interests come first, and the mix changes daily. Nobody is shown your position: others see your city if you chose one, or only a rough distance range. You can switch between GPS, a city and Anywhere in your Profile.",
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
    answer: "Choose a city to see posts from that city only. GPS mode shows nearby posts within 50 km, including posts in nearby cities. Choose Anywhere for the global feed. A post is short: up to 200 characters, and on the website up to 20 words. You can like, reply to or report a post, and delete your own posts.",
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
    answer: "Ranked duels change your rating and earn Beans. Both players must use the official mobile app and pass device verification through the whole duel. That verification is not switched on yet, so for now every duel is casual: no rating change and no Beans. Beans cannot be bought. Play on your own, without AI, lookups or outside help. For how a duel is played, ask “How do duels work?”",
    category: 'features',
    keywords: ['ranked', 'trivia', 'duel', 'beans', 'rating', 'casual'],
    isActive: true
  },
  {
    question: 'How do I ignore or report a user?',
    answer: "Use Ignore to block someone. Website: the menu (⋮) in your chat with them → Ignore. App: tap their name at the top of the chat, then Ignore. They can no longer message you, and a friendship ends. To report someone, choose Report User in the same menu on the website, or the flag in the app, then pick the reasons and send.",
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
    answer: '1) Check your internet connection. 2) In a browser, refresh the page. In the app, close it fully and open it again. 3) Make sure your message isn\'t empty and is under the character limit. 4) New accounts can start a limited number of new chats a day. Links need a confirmed email, an account more than a day old, and in a chat 5 minutes and 10 replies from the other person. 5) The other person may not be accepting messages from you. Do not sign out to fix this unless you have linked an email: an account without one cannot be recovered.',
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
  },

  // ADDED WHEN THE SET GREW TO 43 (written 2026-12-31). Every fact was checked
  // against the code at the time: when a limit, a label or a screen changes,
  // change the answer here too (and record the old text above).
  {
    question: "What happens if I sign out?",
    answer: "It depends on whether an email is linked. With a verified email, signing out is safe: you can sign in again with that email on any device. Without an email, the account exists only on that device, and signing out deletes it for good, with its chats, friends and duels. You are warned first and can link an email instead. If you linked an email but have not verified it yet, verify it before you sign out, or you may not get back in. Sign out is in Profile on the website, and in Profile → Settings in the app.",
    category: 'account',
    keywords: ["sign out", "signing out", "signed out", "log out", "logout", "logging out", "logged out"],
    isActive: true
  },
  {
    question: "How do I get my account back on a new phone or browser?",
    answer: "You can get back into an account only if it has a verified email. On the website choose Sign in and use your password or a magic link. In the app choose Send Magic Link on the welcome screen, enter your email and open the link we send you; it works for 15 minutes. An account without an email exists only on the device where it was created: if that phone is lost, the app is removed or the browser data is cleared, it cannot be recovered. To be safe, link an email now: Profile on the website, Profile → Settings in the app.",
    category: 'account',
    keywords: ["new phone", "new device", "another device", "another phone", "different phone", "lost my account", "lost my phone", "get my account back", "recover", "recovery", "reinstall", "reinstalled", "sign in", "log in", "sign back in"],
    isActive: true
  },
  {
    question: "Why didn’t I get the email?",
    answer: "Our emails come from “Coffee Shop” and can take a few minutes. Check your spam or junk folder, and that the address you entered is right. Links expire: the verification link after 24 hours, a magic sign-in link after 15 minutes and a password reset link after 1 hour, so ask for a new one if yours is old. To send the verification email again: Profile → Email on the website, or Profile → Settings → Email Not Verified in the app. Magic links and password resets are sent only to an email that is already verified. Still nothing? Write to support@coffeeshop.chat.",
    category: 'account',
    keywords: ["didn't get the email", "did not get the email", "no email", "email not received", "not received", "never arrived", "verification email", "resend", "spam folder", "junk", "email not arriving", "no verification"],
    isActive: true
  },
  {
    question: "What limits does a new account have?",
    answer: "For its first 24 hours an account has a few limits. It can start up to 10 new conversations a day; replies, and chats with friends, do not count. It cannot send or post links, even with a confirmed email. It can publish 3 posts every 15 minutes. After the first day: up to 40 new conversations a day, links are allowed if your email is confirmed, and 10 posts every 15 minutes. Linking an email does not remove the first-day limits.",
    category: 'account',
    keywords: ["new account limits", "account limits", "limits", "new accounts", "first day", "first 24 hours"],
    isActive: true
  },
  {
    question: "Why is my account limited or banned, and how do I appeal?",
    answer: "A moderator can limit an account after a report or a broken rule. A warning limits nothing. A restriction is temporary, normally 72 hours: you cannot post, comment, send friend requests or challenge people to duels, and you can message only people who wrote to you first. “Account under review” is a pause while a moderator looks at a safety concern; no decision has been made yet. A ban ends your access for a set time or for good, and the ban screen says which. To appeal a ban, use the appeal form on that screen (one appeal per ban). For a restriction or removed content, write to appeals@coffeeshop.chat and ask for the reasons. For a pause you think is a mistake, write to safety@coffeeshop.chat. Bans under the child safety policy cannot be appealed, but if you think it was a mistake, write to safety@coffeeshop.chat. Never send ID documents.",
    category: 'safety',
    keywords: ["banned", "ban", "restricted", "restriction", "suspended", "suspension", "appeal", "appeals", "limited", "under review", "warning", "unban", "account limited"],
    isActive: true
  },
  {
    question: "What happens after I report someone?",
    answer: "Your report goes to a moderator. Reports about someone’s safety (a minor, sexual exploitation, threats or violence) are reviewed promptly; child-safety reports within 24 hours, other reports within 5 days. The person is not told who reported them, and you do not get a message about the outcome. A report made from a chat attaches up to 20 recent messages from both of you, so the moderator can see what happened. Reporting alone does not stop their messages: tick “Also block” in the report, or use Ignore.",
    category: 'safety',
    keywords: ["after i report", "happens after", "reported someone", "report outcome", "who reported me", "know i reported", "will they know"],
    isActive: true
  },
  {
    question: "What should I do if someone threatens me?",
    answer: "If you are in immediate danger, contact your local police or emergency services first. In CoffeeShop: do not reply. Open the person’s profile or the chat menu, choose Report, pick “Threats of violence or harm” and tick “Also block”, so they can no longer message you. Reports about threats are reviewed promptly. You can also write to safety@coffeeshop.chat. Do not meet the person, and do not move the conversation to another app.",
    category: 'safety',
    keywords: ["threat", "threats", "threatens", "threatening", "threatened", "danger", "scared", "afraid", "unsafe", "violence", "blackmail", "stalking", "stalker", "emergency", "police", "harassing"],
    isActive: true
  },
  {
    question: "How old do I have to be to use CoffeeShop?",
    answer: "You must be 18 or older. Everyone confirms this when they create an account, and giving a false age breaks the Terms. If you think someone is under 18, stop chatting and report them with “Suspected underage account”, or write to safety@coffeeshop.chat.",
    category: 'safety',
    keywords: ["age", "how old", "old enough", "minimum age", "age limit", "18", "adult", "adults", "teen", "teenager", "kids", "children"],
    isActive: true
  },
  {
    question: "How do duels work?",
    answer: "Open the Duels tab. “Find a duel” matches you with a person, or with DuelBot when nobody is free; “Play DuelBot” is practice. To challenge one person, use “Challenge to duel” in the menu on their row in the Active tab (website) or on their profile sheet (app). Both players answer the same 7 questions, with 15 seconds for each. A correct answer scores 100 points plus up to 25 for speed; the full bonus applies in the first 3 seconds. You each play when you have time, within 24 hours; a duel that is not finished by then expires. For ratings and Beans, ask “How do ranked duels work?”",
    category: 'features',
    keywords: ["duels", "duel", "challenge", "duelbot", "find a duel", "play a duel", "opponent", "play against"],
    isActive: true
  },
  {
    question: "How do I add a friend?",
    answer: "Use “Add friend” on a person. Website: in the menu on their row in the Active tab, or at the top of your chat with them. App: on their card in Discover, or on their profile sheet. They get a request, and you are friends once they accept. Your friends and requests: Profile → Friends on the website, Profile → Settings → Friends in the app. Without a verified email you can have up to 20 friends; with one, up to 500. Being friends does not show them where you are or when you are online. To remove a friend, open the three dots on their card in your friends list and choose Remove friend. After that only you can send a new request. If someone declines your request, you cannot send them another. Ignoring someone also ends the friendship.",
    category: 'features',
    keywords: ["friend", "friends", "add friend", "friend request", "unfriend", "remove friend", "friends list"],
    isActive: true
  },
  {
    question: "What can I type to TriviaBot?",
    answer: "Open your chat with TriviaBot and type one of these. start or play: begin a game. play science: questions on one of your interests (“play all” goes back to all of them). skip: pass a question. score: your score. interests: your topics. set science: change topic during a game. restart: a new game. stop: end the game. help: the full list. To answer, tap an option or type its number. A right answer moves you up from easy to medium to hard; a wrong answer or a skip takes you back to easy. A game left alone for 24 hours ends by itself. TriviaBot is practice; to play against people, open the Duels tab.",
    category: 'features',
    keywords: ["commands", "triviabot commands", "trivia commands", "skip question", "new game", "restart game", "change topic", "trivia topic", "stop game", "stop trivia", "type to triviabot"],
    isActive: true
  },
  {
    question: "Can I send photos, links or voice messages?",
    answer: "Chats and posts are text only: there are no photos, files or voice messages. Emoji work. Links: you need a confirmed email, and your account must be more than a day old. Then links are allowed in posts, comments and your bio, and in a chat after 5 minutes and 10 replies from the other person. Links to sites known to be dangerous are always refused. Sending the same message to many people who have not replied is blocked.",
    category: 'features',
    keywords: ["photo", "photos", "picture", "pictures", "image", "images", "pic", "pics", "voice", "voice message", "voice note", "audio", "links", "send a link", "url", "attachment", "file", "files", "gif", "video", "emoji"],
    isActive: true
  },
  {
    question: "How do trivia badges work?",
    answer: "A badge shows you are strong in one trivia topic, for example “Science Guru”. You earn it in duels against people (DuelBot and TriviaBot do not count): at least 100 answers in that topic, with 80% or more correct. It stays active while you have played a duel in that topic in the last 30 days; after that it is dormant until you play one again. Your progress appears in your Profile once you have played a duel against a person. Other people see your badge only if your account has a verified email.",
    category: 'features',
    keywords: ["badge", "badges", "trivia badge", "science guru", "dormant", "earn a badge"],
    isActive: true
  },
  {
    question: "How do I delete a chat?",
    answer: "Website: open the conversation’s menu, in the chat list or in the open chat, and choose Delete. App: press and hold the conversation in the Chats list, or tap the bin icon at the top of the chat. This deletes the whole conversation for both of you, for good; it cannot be undone. A single message cannot be deleted or edited. To stop someone from writing again, use Ignore on their profile.",
    category: 'features',
    keywords: ["delete chat", "delete conversation", "delete message", "delete messages", "clear chat", "remove chat", "remove conversation", "unsend", "edit message"],
    isActive: true
  },
  {
    question: "How do ratings work?",
    answer: "Once you have chatted with someone you can give them 1 to 5 stars. Website: click the stars at the top of your chat with them. App: open their profile sheet and choose Rate. You can rate someone when you have both written in the chat, or when they wrote to you first. Rating the same person again replaces your earlier rating. Everyone can see a person’s average and how many ratings they have. The person is not told who rated them.",
    category: 'features',
    keywords: ["rating", "ratings", "rate", "stars", "star", "rate someone", "rated me", "review"],
    isActive: true
  },
  {
    question: "What are Pro and Ghost Mode?",
    answer: "There is no Pro plan or Ghost Mode to switch on in the website or the apps at the moment. CoffeeShop takes no payments: nothing is for sale, and Beans cannot be bought.",
    category: 'features',
    keywords: ["pro", "ghost", "ghost mode", "premium", "subscription", "upgrade", "paid", "buy pro"],
    isActive: true
  },
  {
    question: "Who can message me?",
    answer: "By default anyone can start a chat with you, except people you ignore. To stop new chats, turn off “Allow new direct messages”: on the website in Profile under Direct messages, in the app in Profile → Settings → Privacy. Then only people you have written to can message you. Being friends does not change that, and SupportBot and TriviaBot still work. To stop one person, choose Ignore on their profile or in the chat menu.",
    category: 'privacy',
    keywords: ["who can message", "direct messages", "allow new direct messages", "dms", "dm", "stop messages", "unwanted messages", "strangers message"],
    isActive: true
  },
  {
    question: "Can others see when I’m online?",
    answer: "A dot on your card shows other people that you are online, which means active in the last 5 minutes. In the app you can turn it off: Profile → Settings → Privacy → Show Online Status. You stay in Discover either way. The website has no switch for this. Friends lists never show who is online. The switch does not hide typing dots or read ticks inside a chat.",
    category: 'privacy',
    keywords: ["online", "online status", "show online status", "last seen", "active status", "appear offline", "offline", "invisible"],
    isActive: true
  },
  {
    question: "Can people see my exact location?",
    answer: "No. Nobody is shown your position or your coordinates. If you chose a city, others see that city and its country. If you use GPS, others see only a rough range: under 10 km, 10–50 km, 50–100 km or over 100 km. The position we store is rounded to about 100 metres, and distances are worked out on a coarser grid of about 1 km. You can also choose Anywhere and share no location at all.",
    category: 'privacy',
    keywords: ["exact location", "see my location", "where i am", "where i live", "address", "coordinates", "track", "tracking", "location privacy", "see where"],
    isActive: true
  },
  {
    question: "How do I turn notifications on or off?",
    answer: "In the app: Profile → Settings → Push Notifications turns them on. To turn them off, use your phone’s settings for CoffeeShop. You are notified of a new message, a like on your post, a friend request, a duel challenge and your turn in a duel. On the website: Profile → Settings has “Message Sound” and “Browser Notifications”. Browser notifications tell you about new messages while CoffeeShop is open in a tab.",
    category: 'technical',
    keywords: ["notification", "notifications", "push", "push notifications", "alerts", "sound", "mute", "notify", "browser notifications"],
    isActive: true
  },
  {
    question: "How do I contact a person?",
    answer: "Write to the address that fits. General questions and feedback: support@coffeeshop.chat. Safety concerns and reports: safety@coffeeshop.chat, or the Report button. Your data and privacy: privacy@coffeeshop.chat. A removed post, a restriction or a ban you think is wrong: appeals@coffeeshop.chat. Legal and copyright: legal@coffeeshop.chat. Never send ID documents. To report a bug or suggest something, tell me here: “report bug: …” or “request feature: …”.",
    category: 'general',
    keywords: ["contact", "human", "real person", "talk to someone", "speak to someone", "support email", "email address", "staff", "customer service", "get in touch", "contact support"],
    isActive: true
  },
  {
    question: "Is CoffeeShop free, and who runs it?",
    answer: "Yes, CoffeeShop is free. It takes no payments, shows no ads and does not sell your data. It is an independent, non-commercial project run by an individual, not a company. The software is open source under the AGPL-3.0 licence; the code is linked at the bottom of the About page, and under Profile → Settings → Source code in the app. Questions: support@coffeeshop.chat.",
    category: 'general',
    keywords: ["free", "cost", "price", "pay", "payment", "money", "ads", "advertising", "who runs", "who owns", "who made", "owner", "company", "open source", "source code", "donate"],
    isActive: true
  },
  {
    question: "What does “Use a different server” mean?",
    answer: "CoffeeShop is open source, so other communities can run their own server. In the app, “Use a different server” on the welcome screen (or Profile → Settings → Switch server) lets you enter such a server’s address. A server run by someone else has its own rules, moderators and privacy policy, and coffeeshop.chat cannot see or act on anything that happens there. Each server keeps its own sign-in on your phone, so switching does not sign you out here. If nobody gave you another server’s address, you can ignore this. The website always uses its own server.",
    category: 'general',
    keywords: ["different server", "another server", "other server", "switch server", "own server", "self host", "use a different server", "server address"],
    isActive: true
  },

  // BENGALI (wording approved 2027-01-02). Asked in Bengali script or Banglish,
  // these come before the English answers; see server/supportSearch.ts. Button
  // names stay in English, as people see them.
  {
    question: "কীভাবে শহর বদলাব?",
    answer: "GPS চালু না করেও শহর বেছে নেওয়া যায়। ওয়েবসাইটে: Profile খুলে Location অংশে City চাপুন, দেশ ও শহর বেছে “Confirm location” চাপুন। অ্যাপে: Profile → Edit Profile → Location → “Select Country & City”, তারপর ওপরের টিক চিহ্ন। সারা বিশ্বের ফিডের জন্য ওয়েবসাইটে Anywhere, অ্যাপে “No Location (Browse All)” বেছে নিন। আগের পোস্ট আগের জায়গাতেই থাকবে। ঘণ্টায় ১০ বার পর্যন্ত জায়গা বদলানো যায়।",
    category: "features",
    keywords: ["শহর", "জায়গা", "লোকেশন", "জিপিএস", "গ্লোবাল", "গ্লোবাল ফিড", "gps", "city", "shohor", "location", "global", "global feed"],
    isActive: true
  },
  {
    question: "কীভাবে লোকাল ফিডে পোস্ট করব?",
    answer: "আগে Profile থেকে আপনার শহর বা GPS বেছে নিন। তারপর ওয়েবসাইটে Local ট্যাবে, অ্যাপে Feed ট্যাবে লিখে পোস্ট করুন। পোস্ট ২০০ অক্ষরের মধ্যে হতে হবে, ওয়েবসাইটে ২০ শব্দের মধ্যে। নতুন অ্যাকাউন্ট ১৫ মিনিটে ৩টি পোস্ট দিতে পারে, পরে ১০টি।",
    category: "features",
    keywords: ["পোস্ট", "ফিড", "লোকাল", "লোকাল ফিড", "post", "posts", "feed", "local", "local feed"],
    isActive: true
  },
  {
    question: "কীভাবে ব্লক বা রিপোর্ট করব?",
    answer: "ব্লক করতে Ignore ব্যবহার করুন। ওয়েবসাইটে: চ্যাটের মেনু (⋮) → Ignore। অ্যাপে: চ্যাটের ওপরে নামে চাপ দিয়ে Ignore। তিনি আর মেসেজ দিতে পারবেন না, আর বন্ধুত্ব থাকলে তা শেষ হবে। রিপোর্ট করতে ওয়েবসাইটে একই মেনুর Report User, অ্যাপে পতাকা চিহ্ন চাপুন, তারপর কারণ বেছে পাঠান।",
    category: "safety",
    keywords: ["ব্লক", "রিপোর্ট", "অভিযোগ", "বিরক্ত", "হয়রানি", "গালি", "ignore", "block", "report", "birokto", "gali"],
    isActive: true
  },
  // A word and its inflected forms each count, so these two come before the
  // general answer above when a question names both ("হুমকি … ব্লক").
  {
    question: "কেউ ১৮ বছরের কম বয়সী মনে হলে কী করব?",
    answer: "চ্যাট বন্ধ করুন এবং রিপোর্ট করুন। রিপোর্টে “Suspected underage account” বেছে নিন, অথবা safety@coffeeshop.chat-এ লিখুন। অন্য অ্যাপে বা অন্য অ্যাকাউন্ট থেকে তার সঙ্গে যোগাযোগ করবেন না, আর বয়সের প্রমাণ বা পরিচয়পত্র চাইবেন না। শিশু নিরাপত্তার রিপোর্ট ২৪ ঘণ্টার মধ্যে দেখা হয়। কোনো শিশু এখনই বিপদে থাকলে বাংলাদেশে ৯৯৯ নম্বরে ফোন করুন। শিশু সহায়তার নম্বর ১০৯৮।",
    category: "safety",
    keywords: ["শিশু", "শিশুকে", "শিশুর", "বাচ্চা", "বাচ্চাকে", "বাচ্চার", "নাবালক", "নাবালকের", "নাবালিকা", "নাবালিকার", "অপ্রাপ্তবয়স্ক", "অপ্রাপ্তবয়স্কের", "১৮ বছরের কম", "১৮ এর কম", "nabalok", "nabalika", "baccha", "shishu", "underage", "under 18"],
    isActive: true
  },
  {
    question: "কেউ হুমকি দিলে কী করব?",
    answer: "এখনই বিপদে থাকলে আগে পুলিশকে জানান, বাংলাদেশে ৯৯৯ নম্বরে। হুমকির উত্তর দেবেন না। রিপোর্টে “Threats of violence or harm” বেছে নিন এবং “Also block” চালু করুন, তাহলে তিনি আর মেসেজ দিতে পারবেন না। safety@coffeeshop.chat-এও লিখতে পারেন। তাঁর সঙ্গে দেখা করবেন না, অন্য অ্যাপেও কথা চালাবেন না।",
    category: "safety",
    keywords: ["হুমকি", "হুমকির", "হুমকিটা", "ভয়", "বিপদ", "বিপদে", "পুলিশ", "humki", "threat", "bipod"],
    isActive: true
  },
  {
    question: "TriviaBot কীভাবে খেলব?",
    answer: "Chat থেকে TriviaBot খুলে “start” লিখুন। উত্তরে চাপ দিন, অথবা ১ থেকে ৪ লিখুন। “skip” লিখলে প্রশ্ন বাদ যায়, “stop” লিখলে খেলা শেষ হয়। মানুষের সঙ্গে খেলতে Duels ট্যাবে যান।",
    category: "features",
    keywords: ["ট্রিভিয়া", "ট্রিভিয়াবট", "কুইজ", "খেলা", "খেলব", "খেলবো", "trivia", "triviabot", "quiz", "khelbo", "khela"],
    isActive: true
  },
];

/**
 * Add every seed entry whose question isn't in the table yet. Runs on every
 * boot, so a new answer added here reaches an existing database (the old
 * "only if empty" seeder never did). Admins can only edit entries, not delete
 * them, so an entry switched off stays off; rewording a question here adds a
 * new entry rather than changing the old one. A changed ANSWER does not reach
 * an existing database by itself: it needs an upgrade rule: see
 * FAQ_ANSWERS_SHIPPED_BEFORE. Changed KEYWORDS travel only with such an
 * upgraded answer.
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
        // The keywords go with the stock answer: a corrected answer can cover
        // words the old one did not ("invite code").
        await storage.updateFaqEntry(stored.id, {answer: current.answer, keywords: current.keywords});
      }
    }
    for (const [question, earlier] of Object.entries(FAQ_KEYWORDS_SHIPPED_BEFORE)) {
      const stored = entries.find(f => f.question === question);
      if (stored && JSON.stringify(stored.keywords) === JSON.stringify(earlier)) {
        await storage.updateFaqEntry(stored.id, {keywords: FAQ_ENTRIES.find(f => f.question === question)!.keywords});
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
