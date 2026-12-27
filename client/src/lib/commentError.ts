import { serverSentence } from "./errorText";

// What to tell someone whose reply the server refused. A refused reply used to
// fail silently: the text stayed in the box and nothing said why (found
// 2026-12-25 with a link from a first-day account, which the server answers
// with "Links are available after your first day.").
const FALLBACK = "Your reply was not posted. Try again in a moment.";

export function commentErrorMessage(error: unknown): string {
  return serverSentence(error, FALLBACK);
}
