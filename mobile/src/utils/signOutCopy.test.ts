import {signOutCopy, signOutDeletesAccount, signOutRisk} from './signOutCopy';

// Signing out of an account with no email gave no warning in the app
// ("Are you sure you want to logout?"), and the account stayed on the server
// with nobody able to sign in to it (found 2026-12-26).

describe('signOutRisk', () => {
  it('no email: the account is lost on sign-out', () => {
    expect(signOutRisk({hasEmail: false})).toBe('anonymous');
    expect(signOutRisk(undefined)).toBe('anonymous');
  });
  it('an email that is not verified cannot be used to sign in yet', () => {
    expect(signOutRisk({hasEmail: true, emailVerified: false})).toBe('unverified');
  });
  it('a verified email: nothing is lost', () => {
    expect(signOutRisk({hasEmail: true, emailVerified: true})).toBe('none');
  });
});

describe('signOutDeletesAccount', () => {
  it('only when the server has said there is no email', () => {
    expect(signOutDeletesAccount({hasEmail: false})).toBe(true);
    expect(signOutDeletesAccount({hasEmail: true, emailVerified: false})).toBe(false);
    expect(signOutDeletesAccount({hasEmail: true, emailVerified: true})).toBe(false);
  });
  it('never on a guess: not loaded yet means a plain sign-out', () => {
    expect(signOutDeletesAccount(undefined)).toBe(false);
    expect(signOutDeletesAccount({})).toBe(false);
  });
});

describe('signOutCopy', () => {
  it('no email: says the account cannot be signed back in to, and that it is gone for good', () => {
    const copy = signOutCopy({risk: 'anonymous', username: 'QuietHeron12'});
    expect(copy.title).toBe('You can’t sign back in to this account');
    expect(copy.lead).toBe('QuietHeron12 has no email linked, so it exists only on this phone.');
    expect(copy.callout).toContain('gone for good');
    expect(copy.tail).toBe('Link an email first to keep it.');
  });
  it('on another server, names it', () => {
    const copy = signOutCopy({risk: 'anonymous', username: 'QuietHeron12', serverName: 'chat.example.org'});
    expect(copy.lead).toBe('QuietHeron12 has no email linked, so it exists only on this phone, on chat.example.org.');
  });
  it('still reads as a sentence without a username', () => {
    expect(signOutCopy({risk: 'anonymous'}).lead).toMatch(/^This account has no email linked/);
  });
  it('unverified email: verify first', () => {
    const copy = signOutCopy({risk: 'unverified', username: 'x'});
    expect(copy.title).toBe('Verify your email first');
    expect(copy.callout).toContain('you may lose this account');
    expect(copy.tail).toBeNull();
  });
  it('verified email: a plain question, no warning box', () => {
    const copy = signOutCopy({risk: 'none', username: 'x'});
    expect(copy.title).toBe('Sign out?');
    expect(copy.callout).toBeNull();
  });
});
