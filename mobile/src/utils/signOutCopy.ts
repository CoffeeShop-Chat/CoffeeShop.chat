// Signing out (Settings → Sign out): the decision and the words, pure so they
// are tested without native modules. Mirrors the web's client/src/lib/accountCopy.ts.

export interface EmailStatus {
  hasEmail?: boolean;
  emailVerified?: boolean;
}

export type SignOutRisk = 'anonymous' | 'unverified' | 'none';

/**
 * Whether signing out would lock the person out of this account. An account
 * with no email lives only in this phone's sign-in: signing out loses it.
 */
export function signOutRisk(email: EmailStatus | undefined): SignOutRisk {
  if (!email?.hasEmail) return 'anonymous';
  if (!email.emailVerified) return 'unverified';
  return 'none';
}

/**
 * Whether "Sign out anyway" also deletes the account. True only when the
 * server has said there is no email. While that answer is missing, sign-out
 * stays a plain sign-out: deleting on a guess could cost someone a real
 * account. (The server also refuses to delete one that has an email.)
 */
export function signOutDeletesAccount(email: EmailStatus | undefined): boolean {
  return email?.hasEmail === false;
}

export interface SignOutCopy {
  eyebrow: string;
  title: string;
  lead: string;
  /** The consequence, shown in the warn box. */
  callout: string | null;
  tail: string | null;
}

export const SIGN_OUT_FAILED = 'Couldn’t sign out. Check your connection and try again.';

/**
 * The words of the sign-out warning. `serverName` is given only on a server
 * other than the app's default one: each server keeps its own sign-in, so the
 * sentence says which one this account lives on.
 */
export function signOutCopy(input: {risk: SignOutRisk; username?: string | null; serverName?: string | null}): SignOutCopy {
  if (input.risk === 'none') {
    return {
      eyebrow: 'Signed in with email',
      title: 'Sign out?',
      lead: 'You can sign back in with your email on any device.',
      callout: null,
      tail: null,
    };
  }
  if (input.risk === 'unverified') {
    return {
      eyebrow: 'Email not verified',
      title: 'Verify your email first',
      lead: 'Your email isn’t verified yet, so you can’t sign back in with it.',
      callout: 'Verify it from the link we emailed you before signing out, or you may lose this account.',
      tail: null,
    };
  }
  const where = input.serverName ? `only on this phone, on ${input.serverName}.` : 'only on this phone.';
  return {
    eyebrow: 'Anonymous account',
    title: 'You can’t sign back in to this account',
    lead: `${input.username || 'This account'} has no email linked, so it exists ${where}`,
    callout: 'If you sign out, it — with your chats, friends and duels — is gone for good.',
    tail: 'Link an email first to keep it.',
  };
}
