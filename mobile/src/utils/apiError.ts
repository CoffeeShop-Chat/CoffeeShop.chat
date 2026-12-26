/**
 * A non-OK reply from a server. The message keeps the long-standing
 * `"<status>: <message>"` shape, so every existing `message.includes('409')`
 * style check still works; the fields carry what the server said in full.
 * No native imports: usable from pure helpers and tests.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The reply's `code`, when its JSON body had one (e.g. `SIGNUP_BUSY`). */
    public code?: string,
    /** Whole seconds from the reply's Retry-After header, when it sent one. */
    public retryAfterSeconds?: number,
  ) {
    super(`${status}: ${message}`);
    this.name = 'ApiError';
  }
}
