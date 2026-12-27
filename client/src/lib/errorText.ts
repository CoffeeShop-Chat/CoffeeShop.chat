// What to tell someone whose request the server refused: the server's own
// sentence when it sent one, otherwise the caller's fallback. `apiRequest`
// throws `"<status>: <message>"`; the status code is not for people, and a
// refusal such as "Your account is restricted right now…" must not be replaced
// by "try again" (found 2026-12-26 with a restricted account).

const STATUS_PHRASE = /^(bad request|unauthorized|forbidden|not found|conflict|payload too large|too many requests)$/i;

export function serverSentence(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message.trim() : "";
  const status = /^(\d{3}): /.exec(raw);
  // A server fault has nothing useful to say to the person.
  if (status && status[1].startsWith("5")) return fallback;
  const message = status ? raw.slice(status[0].length).trim() : raw;
  // Never a bare status line, markup or a stack trace.
  if (!message || message.length > 200 || /^\d{3}\b|[<>{}]/.test(message) || STATUS_PHRASE.test(message)) return fallback;
  return message;
}
