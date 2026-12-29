// Deleting an account (Settings → Delete Account): the words, pure so they are
// tested without native modules. They must match what is kept: a copy of
// reported material stays for safety review (Privacy Policy, section 6), so
// nothing here promises that "all data" is deleted. Mirrors the web dialog in
// client/src/components/profile/ProfileTab.tsx. Founder-approved 2026-12-29;
// a change to the wording needs the founder's approval again.

/** Under the "Delete Account" row. */
export const DELETE_ACCOUNT_SUBTITLE = 'Permanently delete your account and your content';

/** The first confirm, before the person types DELETE. */
export const DELETE_ACCOUNT_CONFIRM =
  'This permanently deletes your profile, posts, comments, chats, friends, duels and Beans. ' +
  'It can’t be undone. Copies in our backups are gone within 30 days. ' +
  'If something of yours was reported, a copy of the reported material is kept for safety review, as the Privacy Policy describes.';
