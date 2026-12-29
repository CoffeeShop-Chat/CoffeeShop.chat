import {DELETE_ACCOUNT_CONFIRM, DELETE_ACCOUNT_SUBTITLE} from './deleteAccountCopy';

// What the app says about deleting an account must match what is kept: a copy
// of reported material stays for safety review (Privacy Policy, section 6).
// Until 2026-12-29 the app said "All your data will be deleted".
describe('delete-account wording', () => {
  it('the Settings row speaks of the account and its content, not of all data', () => {
    expect(DELETE_ACCOUNT_SUBTITLE).toBe('Permanently delete your account and your content');
  });

  it('the confirm message names what is deleted, the backups and the reported material that is kept', () => {
    expect(DELETE_ACCOUNT_CONFIRM).toBe(
      'This permanently deletes your profile, posts, comments, chats, friends, duels and Beans. ' +
        'It can’t be undone. Copies in our backups are gone within 30 days. ' +
        'If something of yours was reported, a copy of the reported material is kept for safety review, as the Privacy Policy describes.',
    );
  });

  it('neither text promises that all data is deleted', () => {
    expect(`${DELETE_ACCOUNT_SUBTITLE} ${DELETE_ACCOUNT_CONFIRM}`).not.toMatch(/all (your )?data/i);
  });
});
