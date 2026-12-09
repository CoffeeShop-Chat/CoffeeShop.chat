// Where the server finds its Firebase credentials for push notifications.
// Pure (the environment and the file reader are passed in) so it is unit-testable
// and so no error message can carry key material.

export type FirebaseServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  [key: string]: unknown;
};

export type FirebaseCredentials =
  | { kind: 'service_account'; source: 'json' | 'file'; serviceAccount: FirebaseServiceAccount; projectId: string }
  | { kind: 'default_credentials'; projectId: string }
  | { kind: 'none' };

type Env = Record<string, string | undefined>;

const REQUIRED = ['project_id', 'client_email', 'private_key'] as const;

function parseServiceAccount(text: string, setting: string): FirebaseServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${setting} is not valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${setting} is not a service account key (expected a JSON object)`);
  }
  const account = parsed as Record<string, unknown>;
  for (const field of REQUIRED) {
    if (typeof account[field] !== 'string' || account[field] === '') {
      throw new Error(`${setting} is not a service account key (missing ${field})`);
    }
  }
  return account as FirebaseServiceAccount;
}

/**
 * Order: FIREBASE_SERVICE_ACCOUNT_JSON (the key as one line of JSON — the only
 * form that works in a container with no mounted files), then
 * FIREBASE_SERVICE_ACCOUNT_PATH (a key file), then FIREBASE_PROJECT_ID alone
 * (Application Default Credentials, on Google infrastructure).
 * Throws an Error naming the setting — never its value — when a key is unusable.
 */
export function resolveFirebaseCredentials(env: Env, readFile: (path: string) => string): FirebaseCredentials {
  const json = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const path = env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
  const projectId = env.FIREBASE_PROJECT_ID?.trim();

  if (json) {
    const serviceAccount = parseServiceAccount(json, 'FIREBASE_SERVICE_ACCOUNT_JSON');
    return { kind: 'service_account', source: 'json', serviceAccount, projectId: projectId || serviceAccount.project_id };
  }
  if (path) {
    let text: string;
    try {
      text = readFile(path);
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_PATH points to a file that cannot be read');
    }
    const serviceAccount = parseServiceAccount(text, 'FIREBASE_SERVICE_ACCOUNT_PATH');
    return { kind: 'service_account', source: 'file', serviceAccount, projectId: projectId || serviceAccount.project_id };
  }
  if (projectId) {
    return { kind: 'default_credentials', projectId };
  }
  return { kind: 'none' };
}
