// What to tell someone whose reply the server refused. A refused reply used to
// fail silently: the text stayed in the box and nothing said why (found
// 2026-12-25 with a link from a first-day account, which the server answers
// with "Links are available after your first day.").
const FALLBACK = "Your reply was not posted. Try again in a moment.";

export function commentErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : "";
  // The server's own sentence when there is one; never a raw status line,
  // markup or a stack trace.
  if (!message || message.length > 200 || /^\d{3}\b|[<>{}]/.test(message)) return FALLBACK;
  return message;
}
