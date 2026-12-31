/**
 * The server's password rule (`server/passwordUtils.ts`), checked in the app so
 * a refusal is explained before anything is sent. Pinned against the server's
 * own function by `tests/unit/mobilePasswordRules.test.ts`.
 */
export const PASSWORD_RULE =
  'Use at least 12 characters, with upper and lower case letters, a number and a symbol';

export function meetsPasswordRule(password: string): boolean {
  return (
    password.length >= 12 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)
  );
}
